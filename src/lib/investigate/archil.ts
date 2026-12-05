// The teammate's fraud investigator on Archil, as one more way to run an investigation (recipes.ts: ARCHIL_REVIEW says for which transaction).
// This side builds the case packet from our case file, sends it through the teammate's own contract (POST /api/fraud/investigate,
// header x-trade-pin, body = FraudCase from src/lib/fraudCase.ts) and turns the answer into the live view's events.
// The answer is not streamed: the route writes the case onto the Archil disk, runs agents/fraud/investigate.mjs in a one-shot microVM
// (three tools on the case file, Gemini for the memos and the proposal, policyGate() in code) and returns the whole investigation.
// Advisory only, like the rest: nothing here places, releases or re-scores an order.
import { z } from "zod";
import { amount } from "../checks";
import { FRAUD_LABEL, type ScoredTx } from "../fraud";
import type { FraudCase, FraudHistory } from "../fraudCase";
import type { Emit, Sleep } from "./demo";
import { modelName } from "./run";
import type { CaseFile } from "./tools";
import type { Evidence, Verdict, VerdictKind } from "./types";

/** A problem worth showing as it is (the route said no, or answered something this view can't read). */
export class ArchilError extends Error {}

/** The model the route asks for, cleaned the way the route cleans it. Gemini may answer with a fallback; the answer says which. */
export const fraudModel = () => (process.env.FRAUD_MODEL || "gemini-4-hydrogen").replace(/[^a-zA-Z0-9._-]/g, "") || "gemini-4-hydrogen";

/** One call to the teammate's route: its status and its JSON body (null when the body isn't JSON). */
export type FraudCall = (body: FraudCase) => Promise<{ status: number; json: unknown }>;
export type ArchilOptions = { call: FraudCall; fresh?: boolean };

/** The call, through the route's own handler: the same Request and Response an HTTP client gets, without a network hop
 *  (one process, so no deployment protection in the way). `handler` is POST from src/app/api/fraud/investigate/route.ts. */
export function routeCall(handler: (req: Request) => Promise<Response>, pin: string, base: string): FraudCall {
  return async (body) => {
    const res = await handler(new Request(new URL("/api/fraud/investigate", base), {
      method: "POST",
      headers: { "content-type": "application/json", "x-trade-pin": pin },
      body: JSON.stringify(body),
    }));
    return { status: res.status, json: await res.json().catch(() => null) };
  };
}

// ---- The answer, as agents/fraud/investigate.mjs (runInvestigation / inconclusiveResult) and the route build it ----

const Decision = z.enum(["false_positive", "fraud", "inconclusive"]);
const Friction = z.enum(["hold", "ask_customer"]);
type FraudDecision = z.infer<typeof Decision>;
type FrictionKind = z.infer<typeof Friction>;

/** factSheet(): fixed labels computed in code from the case, never by the model. */
const FactSheet = z.object({
  velocity: z.string(), size: z.string(), drain: z.string(), sellFraction: z.number().nullable(),
  ordersLast60Min: z.number(), notionalLast60Min: z.number(),
  medianNotionalLast20: z.number().nullable(), thisNotionalOverMedian: z.number().nullable(),
  historyCount: z.number(), recentBlockedCount: z.number(),
  actor: z.string(), proposalReason: z.string().nullable(), missing: z.array(z.string()),
  flaggedBy: z.string().nullable(), flagReason: z.string().nullable(),
}).partial();

const Investigation = z.object({
  caseId: z.string().nullable().optional(),
  symbol: z.string().nullable().optional(),
  decision: Decision,            // after the policy gate: final
  friction: Friction,
  pattern: z.string().default("insufficient_history"),
  reasoning: z.string().default(""),
  narrative: z.string().default(""),
  proposal: z.object({ decision: Decision, friction: Friction, reasoning: z.string() }).nullable().default(null), // the model's, before the gate
  policyNotes: z.array(z.string()).default([]),
  factSheet: FactSheet.default({}),
  toolCalls: z.array(z.object({ agent: z.string().optional(), name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}), result: z.unknown() })).default([]),
  trace: z.array(z.string()).default([]), // [prior-activity memo, event note, case note]
  model: z.string().nullable().default(null),
  durationMs: z.number().default(0),
});
export type FraudInvestigation = z.infer<typeof Investigation>;

/** What POST /api/fraud/investigate answers: 200 with the investigation (cached when the disk already had this case id),
 *  or ok:false with a reason (400 bad packet, 401 PIN, 503 not configured, 502 Archil or the agent failed: a hold). */
export const FraudAnswer = z.union([
  z.object({ ok: z.literal(true), cached: z.boolean().default(false), exitCode: z.number().optional(), investigation: Investigation }),
  z.object({ ok: z.literal(false), reason: z.string(), decision: z.string().optional(), friction: z.string().optional(), stderr: z.string().optional() }),
]);

// ---- The case packet ----

const iso = (d: Date | string) => new Date(d).toISOString();
const ms = (d: Date | string) => new Date(d).getTime();
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const secs = (t: number) => `${(t / 1000).toFixed(1)} s`;

/** Earlier orders in the packet. The investigator reads the 20 most recent; a few more cost nothing. */
const HISTORY = 50;

/** The case id is the cache key on the Archil disk: the same id gets the stored answer back. A fresh run gets a new id. */
export const caseIdFor = (txId: string, fresh: boolean, now = Date.now()) => (fresh ? `${txId}-r${now.toString(36)}` : txId);

/** Our fraud check's verdict in a sentence: the packet's flagReason. */
export const flagReason = (t: ScoredTx) =>
  `${FRAUD_LABEL[t.classification]}, score ${t.score}/100: ${t.signals.map((s) => `${s.why} (+${s.points})`).join("; ") || "no warning signs"}`;

/** What the account held just before the order, as far as the ledger shows: net dollars filled per asset (buys minus sells).
 *  An estimate: the ledger keeps what was paid, not today's prices, and no cash balance, so cash and equity stay out. */
function positions(rows: ScoredTx[]): { symbol: string; value: number }[] {
  const net = new Map<string, number>();
  for (const r of rows) {
    const v = amount(r.notional);
    if (r.decision !== "allowed" || r.status !== "filled" || v === undefined || typeof r.symbol !== "string") continue;
    net.set(r.symbol, (net.get(r.symbol) ?? 0) + (r.side === "sell" ? -v : r.side === "buy" ? v : 0));
  }
  return [...net].filter(([, v]) => v > 0).map(([symbol, v]) => ({ symbol, value: Math.round(v * 100) / 100 }));
}

/** Our case file as the teammate's case packet (src/lib/fraudCase.ts). Undefined when the order can't be one:
 *  the packet needs a buy or a sell of a positive amount, and some flagged orders are malformed on purpose. */
export function toFraudCase(c: CaseFile, caseId: string): FraudCase | undefined {
  const t = c.tx, n = amount(t.notional);
  if ((t.side !== "buy" && t.side !== "sell") || n === undefined || n <= 0 || typeof t.symbol !== "string" || !t.symbol.trim()) return undefined;
  const before = c.set.filter((x) => x.id !== t.id && ms(x.at) <= ms(t.at)).sort((a, b) => ms(b.at) - ms(a.at));
  const history = before.slice(0, HISTORY).map((h): FraudHistory => {
    const v = amount(h.notional);
    return { at: iso(h.at), actor: h.actor, side: String(h.side), symbol: String(h.symbol), ...(v !== undefined ? { notional: v } : {}), decision: h.decision };
  });
  return {
    caseId,
    flaggedBy: "transactions-fraud-check",
    flagReason: flagReason(t),
    transaction: { at: iso(t.at), actor: t.actor, symbol: t.symbol, side: t.side, notional: n, ...(t.agentReason ? { proposalReason: t.agentReason } : {}) },
    account: { positions: positions(before) },
    history,
  };
}

// ---- The answer, as the live view shows it ----

const KIND: Record<FraudDecision, VerdictKind> = { fraud: "fraud_confirmed", false_positive: "false_positive", inconclusive: "inconclusive" };
const DECISION_WORD: Record<FraudDecision, string> = { fraud: "fraud", false_positive: "false positive", inconclusive: "inconclusive" };
const FRICTION_WORD: Record<FrictionKind, string> = { hold: "hold", ask_customer: "ask the customer" };
const PATTERN: Record<string, { text: string; to: Evidence["points_to"] }> = {
  size_break: { text: "the amount breaks from the account's recent orders", to: "fraud" },
  velocity_burst: { text: "orders came in a burst", to: "fraud" },
  position_drain: { text: "a sell of most of the position", to: "fraud" },
  retry_after_block: { text: "a retry after orders were blocked", to: "fraud" },
  agent_order_mismatch: { text: "the trading agent's stated reason doesn't match this order", to: "fraud" },
  matches_history: { text: "the order fits the account's history", to: "legitimate" },
  insufficient_history: { text: "too little history to compare", to: "neutral" },
};

type Facts = FraudInvestigation["factSheet"];

/** inconclusiveResult(): the investigator stopped before it had a proposal (Gemini failed or timed out, no key). By design it then
 *  answers inconclusive + hold, so a person decides. Not a judgement on the order, so the view says what happened instead. */
export const stoppedEarly = (inv: FraudInvestigation) => !inv.proposal && !inv.model && inv.toolCalls.length === 0;
const earlyReason = (inv: FraudInvestigation) => inv.policyNotes.join(" ").trim() || inv.reasoning.trim() || "no reason given";

/** The fact sheet in one line, for its tool row. */
function factLine(f: Facts): string {
  const size = f.size === undefined ? "" : `size ${f.size}${f.thisNotionalOverMedian != null ? ` (${f.thisNotionalOverMedian}× the median)` : ""}`;
  const drain = f.drain === undefined ? "" : f.drain === "not_a_sell" ? "not a sell" : `sell: ${f.drain}${f.sellFraction != null ? ` (${Math.round(f.sellFraction * 100)}% of the position)` : ""}`;
  return [size, f.velocity && `pace ${f.velocity}`, drain,
    f.historyCount !== undefined && `${plural(f.historyCount, "earlier order")}, ${f.recentBlockedCount ?? 0} blocked`,
    f.missing?.length ? `missing: ${f.missing.join(", ")}` : ""].filter(Boolean).join(" · ") || "Labels for the case";
}

/** One line for a tool the investigator ran inside the microVM. */
function toolSummary(name: string, result: unknown): { ok: boolean; summary: string } {
  if (result && typeof result === "object" && !Array.isArray(result) && "error" in result) return { ok: false, summary: String((result as { error: unknown }).error) };
  if (name === "get_fact_sheet") return { ok: true, summary: factLine((result ?? {}) as Facts) };
  if (name === "get_history" && Array.isArray(result)) return { ok: true, summary: result.length ? `${plural(result.length, "earlier order")}, newest first` : "No earlier orders in the case" };
  if (name === "get_prior_investigations" && Array.isArray(result)) {
    if (!result.length) return { ok: true, summary: "No earlier investigations of this asset on the disk" };
    const by = result.reduce<Record<string, number>>((m, r) => { const d = String((r as { decision?: unknown })?.decision ?? "unknown"); m[d] = (m[d] ?? 0) + 1; return m; }, {});
    return { ok: true, summary: `${plural(result.length, "earlier case")} on the disk: ${Object.entries(by).map(([d, n]) => `${n} ${DECISION_WORD[d as FraudDecision] ?? d}`).join(", ")}` };
  }
  return { ok: true, summary: "Returned data" };
}

/** What the fact sheet says, as evidence. The labels are the investigator's own, computed in code; which way each points is ours. */
function evidenceOf(inv: FraudInvestigation): Evidence[] {
  const f = inv.factSheet, out: Evidence[] = [];
  const p = PATTERN[inv.pattern];
  // The pattern is the event investigator's pick; when it never ran, the field is only the fallback's placeholder.
  if (!stoppedEarly(inv)) out.push({ finding: `Pattern ${inv.pattern}: ${p?.text ?? "named by the event investigator"}.`, points_to: p?.to ?? "neutral" });
  if (f.size && f.size !== "unknown") {
    const ratio = f.thisNotionalOverMedian != null ? `, ${f.thisNotionalOverMedian}× the median of the last 20 orders${f.medianNotionalLast20 != null ? ` (${usd(f.medianNotionalLast20)})` : ""}` : "";
    out.push({ finding: `Size: ${f.size}${ratio}.`, points_to: f.size === "typical" ? "legitimate" : "fraud" });
  }
  if (f.velocity) {
    out.push({ finding: `Pace: ${f.velocity}, ${plural(f.ordersLast60Min ?? 0, "order")} (${usd(f.notionalLast60Min ?? 0)}) in the hour before.`, points_to: f.velocity === "burst" ? "fraud" : f.velocity === "quiet" ? "legitimate" : "neutral" });
  }
  if (f.drain && f.drain !== "not_a_sell" && f.drain !== "unknown") {
    out.push({ finding: `Sells ${f.sellFraction != null ? `${Math.round(f.sellFraction * 100)}%` : "part"} of the position (${f.drain}).`, points_to: f.drain === "partial" ? "neutral" : "fraud" });
  }
  if (f.recentBlockedCount) {
    out.push({ finding: `${f.recentBlockedCount} of the last 20 orders ${f.recentBlockedCount === 1 ? "was" : "were"} blocked by the guard.`, points_to: f.recentBlockedCount >= 2 ? "fraud" : "neutral" });
  }
  if (f.actor === "agent") out.push({ finding: `Proposed by the trading agent${f.proposalReason ? `, which said: “${f.proposalReason}”` : ""}.`, points_to: "neutral" });
  if (f.historyCount !== undefined && f.historyCount < 5) out.push({ finding: `Only ${plural(f.historyCount, "earlier order")}: a thin record.`, points_to: "neutral" });
  if (f.missing?.length) out.push({ finding: `Missing from the case: ${f.missing.join(", ")}.`, points_to: "neutral" });
  return out;
}

/** The final, gated decision as our verdict card. The investigator gives no confidence; it gives a friction (hold or ask the customer). */
export function toVerdict(inv: FraudInvestigation): Verdict {
  return {
    verdict: KIND[inv.decision],
    summary: stoppedEarly(inv)
      ? `The investigator on Archil couldn't finish (${earlyReason(inv).replace(/\.$/, "")}), so it answered with its fallback: inconclusive and hold, for a person to decide. This says nothing about the order itself; Run again to retry.`
      : inv.narrative.trim() || inv.reasoning.trim() || "The investigator wrote no case note.",
    evidence: evidenceOf(inv),
    recommended_action: inv.friction === "ask_customer"
      ? "Ask the customer to confirm the order: the investigator suggests a confirmation, not a block."
      : "Hold: keep the order stopped until a person has looked at the case.",
    friction: inv.friction,
    ...(inv.proposal ? { gate: { proposed: KIND[inv.proposal.decision], notes: inv.policyNotes } } : {}),
  };
}

/** The policy gate's line in the log: what it changed, or that it had nothing to tighten. */
function gateText(inv: FraudInvestigation): string {
  const final = `${DECISION_WORD[inv.decision]}, ${FRICTION_WORD[inv.friction]}`;
  const p = inv.proposal;
  if (!p) return `No proposal reached the policy gate: the investigator stopped early. Its fallback: ${final}.`;
  const was = `${DECISION_WORD[p.decision]}, ${FRICTION_WORD[p.friction]}`;
  return was === final
    ? `Policy gate (code): nothing to tighten. The proposal stands: ${final}.`
    : `Policy gate (code) tightened the proposal: ${was} → ${final}. ${inv.policyNotes.join(" ")}`.trim();
}

/** Waits for `p`, but gives up (rejects) as soon as the run is stopped. The route keeps going on its own; its answer is dropped. */
const untilStopped = <T,>(p: Promise<T>, signal: AbortSignal) => new Promise<T>((resolve, reject) => {
  if (signal.aborted) return reject(new Error("stopped"));
  const stop = () => reject(new Error("stopped"));
  signal.addEventListener("abort", stop, { once: true });
  p.then((v) => { signal.removeEventListener("abort", stop); resolve(v); }, (e) => { signal.removeEventListener("abort", stop); reject(e); });
});

/** Sends the case, waits for the whole answer (40 to 90 s in our runs; under a second when the disk has this case cached),
 *  then lays out what the investigator did as live-view events and returns the verdict. Throws ArchilError when there is none. */
export async function runArchil(c: CaseFile, emit: Emit, opts: ArchilOptions & { sleep: Sleep; signal: AbortSignal }): Promise<Verdict> {
  const caseId = caseIdFor(c.tx.id, !!opts.fresh);
  const body = toFraudCase(c, caseId);
  if (!body) throw new ArchilError("This order can't go to the Archil investigator: its case needs a buy or a sell of a positive dollar amount.");

  const id = "archil";
  emit({
    type: "tool_call", id, name: "archil_investigate",
    input: { caseId, order: `${body.transaction.side} ${usd(body.transaction.notional)} ${body.transaction.symbol}`, history: plural(body.history?.length ?? 0, "earlier order"), flag: `${FRAUD_LABEL[c.tx.classification]} ${c.tx.score}/100` },
  });
  emit({ type: "notice", text: "Sent. Archil writes the case onto its disk, starts a one-shot microVM and runs the investigator there. The answer comes back whole, not step by step: usually 40 to 90 s." });
  const t0 = Date.now();
  const res = await untilStopped(opts.call(body), opts.signal);
  const took = Date.now() - t0;
  // Shown under "request and response" in the live view: the packet as sent (the PIN masked) and the answer as received.
  const data = { request: { method: "POST", path: "/api/fraud/investigate", headers: { "x-trade-pin": "•••" }, body }, response: { status: res.status, body: res.json } };

  const parsed = FraudAnswer.safeParse(res.json);
  if (!parsed.success) {
    emit({ type: "tool_result", id, name: "archil_investigate", ok: false, summary: `HTTP ${res.status}: not an answer this view can read`, data, ms: took });
    throw new ArchilError(`The Archil investigator answered (HTTP ${res.status}), but not with an investigation this view can read.`);
  }
  const a = parsed.data;
  if (!a.ok) {
    emit({ type: "tool_result", id, name: "archil_investigate", ok: false, summary: `HTTP ${res.status}: ${a.reason}`, data, ms: took });
    throw new ArchilError(`The Archil investigator didn't finish (HTTP ${res.status}): ${a.reason}.${a.decision ? ` Its fallback is ${a.decision}, ${a.friction ?? "hold"}.` : ""}`);
  }

  const inv = a.investigation, model = modelName(inv.model ?? undefined);
  const early = stoppedEarly(inv);
  emit({
    type: "tool_result", id, name: "archil_investigate", ok: !early, data, ms: took,
    summary: early
      ? `HTTP ${res.status}, but the investigator stopped early in the microVM: ${earlyReason(inv)}`
      : a.cached
        ? `Answered from the Archil disk: case ${caseId} was investigated before (Run again starts a fresh run)`
        : `Ran in a microVM on Archil (exit ${a.exitCode ?? "?"}): ${model}, ${secs(inv.durationMs)} inside`,
  });

  // The rest already happened inside the microVM. Lay it out a beat apart so it reads as the sequence it was.
  const beat = () => opts.sleep(150);
  for (const [i, tc] of inv.toolCalls.entries()) {
    await beat();
    const tid = `archil-tool-${i + 1}`, s = toolSummary(tc.name, tc.result);
    emit({ type: "tool_call", id: tid, name: tc.name, input: tc.arguments });
    emit({ type: "tool_result", id: tid, name: tc.name, ok: s.ok, summary: s.summary, data: tc.result });
  }
  const memo = async (mid: string, label: string, step: string, text: string) => {
    await beat();
    emit({ type: "thought_start", id: mid, kind: "text", label, step });
    emit({ type: "thought_delta", id: mid, text });
    emit({ type: "thought_end", id: mid });
  };
  if (inv.trace[0]) await memo("archil-prior", `Prior-activity investigator · ${model}`, "history", inv.trace[0]);
  if (inv.proposal) {
    await memo("archil-event", `Event investigator · pattern: ${inv.pattern}`, "pattern", inv.trace[1]?.trim() || `${PATTERN[inv.pattern]?.text ?? inv.pattern}.`);
    await memo("archil-proposal", `Triage investigator · proposes ${DECISION_WORD[inv.proposal.decision]}, ${FRICTION_WORD[inv.proposal.friction]}`, "propose", inv.proposal.reasoning);
  }
  await beat();
  emit({ type: "notice", step: "gate", text: gateText(inv) });
  const verdict = toVerdict(inv);
  emit({ type: "verdict", verdict });
  return verdict;
}
