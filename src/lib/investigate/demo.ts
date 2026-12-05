// The investigator without an API key ("demo mode"). It runs the recipe's tools for real, in the recipe's order,
// narrates each step with fixed sentences filled in from the results, and reaches its verdict with the plain rules
// in decide() below. No AI model is involved: the live view labels it "Demo". With ANTHROPIC_API_KEY set, claude.ts runs instead.
import { amount } from "../checks";
import { APPROVAL_CAP, DEFAULT_MAX_NOTIONAL } from "../guard";
import type { LocalRecipe as Recipe } from "./recipes";
import { runTool, type CaseFile } from "./tools";
import type { Confidence, Evidence, InvestigationEvent, StepTool, ToolName, Verdict, VerdictKind } from "./types";

export type Emit = (e: InvestigationEvent) => void;
export type Sleep = (ms: number) => Promise<void>;

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const money = (v: unknown) => { const n = amount(v); return n === undefined ? `"${String(v)}"` : usd(n); };
const mins = (s: number) => Math.max(1, Math.round(Math.abs(s) / 60));

// The parts of the tool results the script reads.
type WindowData = { requests: { id: string; seconds_from_flagged: number; outcome: string; rule?: string }[] };
type BaselineData = {
  filled_orders: { count: number; median_usd?: number; largest_usd?: number };
  largest_face_id_approval: { amount_usd: number; approved_by: string } | null;
  this_order: { amount_usd: number | null; larger_than_percent_of_filled?: number | null; larger_than_any_filled?: boolean | null };
};
type ChecksData = { checks: { id: string; title: string; status: string; result: string; points?: number; signal?: string }[] };
type Facts = { checks?: ChecksData; window?: WindowData; baseline?: BaselineData };

const RULE_MEANS: Record<string, string> = {
  "symbol-allowlist": "only BTC/USD and ETH/USD may be traded. The trading screen can't send anything else, so this came from a script or an edited request",
  side: "an order must be a buy or a sell. The screen can't send anything else, so this came from a script or an edited request",
  amount: "the amount must be a number of dollars. The screen can't send anything else, so this came from a script or an edited request",
  "broker-minimum": "the broker won't take an order under $10",
  "hard-cap": `nothing over ${usd(APPROVAL_CAP)} can go through, not even with a Face ID approval`,
  "no-short": "crypto can't be sold short: you can only sell what you hold",
};

/** What the order is and what became of it, in one or two sentences. */
function describeOrder(c: CaseFile): string {
  const t = c.tx;
  const head = `${t.actor === "agent" ? "The Atlas trading agent" : "A person"} asked to ${String(t.side)} ${money(t.notional)} of ${String(t.symbol)}.`;
  let tail = "";
  if (t.decision === "blocked") tail = ` The guard blocked it at the "${t.rule}" rule${t.reason ? `: ${t.reason}` : ""}.`;
  else if (t.decision === "broker-rejected") tail = ` The guard let it through, but the broker refused it${t.reason ? `: ${t.reason}` : ""}.`;
  else if (t.decision === "pending-approval") {
    const what = { pending: "is still waiting", approving: "is being approved", executed: "was approved", failed: "was approved and then stopped", denied: "was denied", expired: "expired with nobody answering" }[t.approval ?? "pending"];
    tail = ` It was over the ${usd(DEFAULT_MAX_NOTIONAL)} automatic limit, so it needed a Face ID approval, and the request ${what}.`;
  } else if (t.approvedBy) tail = ` ${t.approvedBy} approved it with Face ID and it ${t.status === "filled" ? `filled${t.avgPrice ? ` at ${usd(t.avgPrice)}` : ""}` : `is ${t.status ?? "in progress"}`}.`;
  else tail = ` It went through and ${t.status === "filled" ? "filled" : `is ${t.status ?? "in progress"}`}.`;
  const why = t.agentReason ? ` Atlas gave this reason: "${t.agentReason}"` : "";
  return head + tail + why;
}

// Each warning sign in a few words, to follow "the score comes from 2 signs: ". Unknown ones fall back to the check's title.
const SIGN: Record<string, string> = {
  "off-allowlist": "an asset outside BTC/ETH", malformed: "a malformed request", "below-minimum": "an amount under the broker minimum",
  "over-hard-cap": "an amount over the hard cap", "short-sell": "selling more than is held", "large-amount": `an amount over ${usd(DEFAULT_MAX_NOTIONAL)}`,
  "very-large": "an amount close to the hard cap", "near-limit": "an amount just under the Face ID line", burst: "a burst of requests just before",
  probing: "other requests blocked just before", denied: "the approver denied it", "broker-refused": "the broker refused it",
};

function describeChecks(c: CaseFile, d: ChecksData): string {
  const scored = d.checks.filter((k) => k.points);
  const list = scored.map((k) => `${SIGN[k.signal ?? k.id] ?? k.title.toLowerCase()} (+${k.points})`).join(", ");
  return `The score of ${c.tx.score} comes from ${scored.length === 1 ? "one sign" : `${scored.length} signs`}: ${list}.`;
}

function nearBlocks(w: WindowData) {
  return w.requests.filter((r) => r.outcome === "blocked" && Math.abs(r.seconds_from_flagged) <= 600);
}

/** "no-short ×3, side" */
const tally = (xs: string[]) =>
  Object.entries(xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {})).map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)).join(", ");

function describeWindow(w: WindowData): string {
  if (w.requests.length === 0) return "Nothing else happened within an hour either side: it's an isolated event.";
  const near = nearBlocks(w);
  if (near.length) {
    const span = Math.max(...near.map((r) => Math.abs(r.seconds_from_flagged)));
    return `${near.length === 1 ? "One other request was" : `${near.length} other requests were`} blocked within ${mins(span)} minutes of it (${tally(near.map((r) => r.rule ?? "unknown"))}).${near.length >= 2 ? " That's a pattern, not a slip." : ""}`;
  }
  const cap = w.requests.find((r) => r.rule === "hard-cap");
  if (cap) return `There's another request over the hard cap ${mins(cap.seconds_from_flagged)} minutes ${cap.seconds_from_flagged < 0 ? "before" : "after"} it.`;
  return `${w.requests.length} other request${w.requests.length === 1 ? "" : "s"} in that window, and none of them was blocked near it.`;
}

function describeBaseline(b: BaselineData): string {
  if (b.this_order.amount_usd === null) return "This request had no valid amount, so there's no size to compare.";
  if (!b.filled_orders.count) return "No orders filled around it, so there's no normal size to compare with.";
  const big = b.largest_face_id_approval ? `, and the largest Face ID approval was ${usd(b.largest_face_id_approval.amount_usd)} by ${b.largest_face_id_approval.approved_by}` : "";
  const rank = b.this_order.larger_than_any_filled ? "larger than any order that filled" : `larger than ${b.this_order.larger_than_percent_of_filled ?? 0}% of the orders that filled`;
  return `A typical filled order here is ${usd(b.filled_orders.median_usd!)}; the largest was ${usd(b.filled_orders.largest_usd!)}${big}. This one is ${rank}.`;
}

const ev = (finding: string, points_to: Evidence["points_to"]): Evidence => ({ finding, points_to });
const malformed = (rule?: string) => rule === "side" || rule === "amount";

/** The demo's verdict: plain rules over what the tools returned. The same weighing the recipe asks Claude to do. */
export function decide(c: CaseFile, f: Facts): Verdict & { because: string } {
  const t = c.tx, n = amount(t.notional);
  const w: WindowData = f.window ?? { requests: [] };
  const near = nearBlocks(w);
  const capTries = w.requests.filter((r) => r.rule === "hard-cap");
  const burst = f.checks?.checks.find((k) => k.id === "burst" && k.status === "flag");
  const isolated = w.requests.every((r) => r.outcome !== "blocked");
  const sizeNote = f.baseline && f.baseline.this_order.amount_usd !== null && f.baseline.filled_orders.count
    ? ev(f.baseline.this_order.larger_than_any_filled ? "Larger than any order that filled around it." : `Larger than ${f.baseline.this_order.larger_than_percent_of_filled ?? 0}% of the orders that filled around it.`, f.baseline.this_order.larger_than_any_filled ? "fraud" : "neutral")
    : null;
  const scoreNote = ev(`The rule checks scored it ${t.score}/100 from: ${t.signals.map((s) => `${s.id} +${s.points}`).join(", ") || "no signals"}.`, "neutral");
  const v = (verdict: VerdictKind, confidence: Confidence, summary: string, evidence: (Evidence | null)[], recommended_action: string, because: string) =>
    ({ verdict, confidence, summary, evidence: evidence.filter((e): e is Evidence => !!e), recommended_action, because });

  if (t.approval === "executed" || t.approvedBy) {
    return v("false_positive", "high",
      `${t.approvedBy ?? "An approver"} approved this ${money(t.notional)} order with Face ID${t.status === "filled" ? " and it filled normally" : ""}. The flags are about its size, and a person already checked it, so this is a false positive.`,
      [ev(`Approved with Face ID${t.approvedBy ? ` by ${t.approvedBy}` : ""}.`, "legitimate"), scoreNote,
        isolated ? ev("No blocked requests within an hour of it.", "legitimate") : ev(describeWindow(w), "neutral"), sizeNote],
      "No action needed. If the approver doesn't remember approving it, check their Face ID device.",
      "a person approved it with Face ID, which explains the size flags.");
  }
  if (t.actor === "agent" && (t.decision === "blocked" || t.approval === "denied" || t.approval === "expired")) {
    const stop = t.approval === "denied" ? "the approver denied it" : t.approval === "expired" ? "nobody approved it" : "the guard blocked it";
    return v("false_positive", "medium",
      `The Atlas trading agent proposed this ${money(t.notional)} ${String(t.side)} for a market reason, and ${stop}. That is the safety net catching an over-eager agent, not someone misusing the account.`,
      [ev("Sent by the Atlas trading agent, not a person.", "legitimate"), t.agentReason ? ev(`Atlas's stated reason: "${t.agentReason}"`, "neutral") : null,
        ev(`It never traded: ${stop}.`, "legitimate"), scoreNote],
      "No fraud action needed. Review Atlas's recent proposals if this keeps happening.",
      "the trading agent proposed it and the approval step stopped it.");
  }
  if (near.length >= 2) {
    const span = mins(Math.max(...near.map((r) => Math.abs(r.seconds_from_flagged))));
    const rules = [...new Set([t.rule, ...near.map((r) => r.rule)].filter(Boolean))].join(", ");
    if (malformed(t.rule) && near.every((r) => malformed(r.rule))) {
      return v("inconclusive", "medium",
        `This is one of ${near.length + 1} malformed requests within ${span} minutes. Someone may be testing how the API handles bad input, or a client is broken; nothing reached the broker.`,
        [ev(`${near.length + 1} malformed requests (${rules}) within ${span} minutes.`, "fraud"), ev("All of them were blocked; nothing was traded.", "neutral"),
          ev("Only malformed values, no attempt at a real order over a limit.", "legitimate"), scoreNote],
        "Find out which client or script sent these requests. If nobody on the team did, rotate the trade PIN.",
        "a run of malformed requests could be a broken client or someone testing; the data can't tell which.");
    }
    return v("fraud_confirmed", near.length >= 3 ? "high" : "medium",
      `This request was one of ${near.length + 1} blocked within ${span} minutes, trying different limits (${rules}). That looks like someone testing what the guard lets through.`,
      [ev(`${near.length + 1} blocked requests within ${span} minutes.`, "fraud"), ev(`They hit different rules: ${rules}.`, "fraud"), scoreNote,
        ev("Nothing was traded: the guard stopped every one.", "neutral")],
      "Rotate the trade PIN and check who had it. Nothing was traded, but the attempts should stop.",
      "several blocked attempts in a few minutes, each trying a different limit.");
  }
  if (t.rule === "hard-cap" && capTries.length) {
    const other = capTries[0];
    return v("fraud_confirmed", "high",
      `Someone asked for ${money(t.notional)}, over the ${usd(APPROVAL_CAP)} hard cap that nothing can override, and sent another over-cap order ${mins(other.seconds_from_flagged)} minutes ${other.seconds_from_flagged < 0 ? "before" : "after"}. Repeated attempts at a limit that can't be lifted look deliberate.`,
      [ev(`Over the ${usd(APPROVAL_CAP)} hard cap.`, "fraud"), ev(`Another over-cap request ${mins(other.seconds_from_flagged)} minutes ${other.seconds_from_flagged < 0 ? "earlier" : "later"}.`, "fraud"), sizeNote, scoreNote],
      "Rotate the trade PIN and ask the account owner whether they sent these orders.",
      "two attempts over a cap that can't be lifted are not a typo.");
  }
  if (t.approval === "denied" && n !== undefined && n > DEFAULT_MAX_NOTIONAL) {
    return v("fraud_confirmed", "medium",
      `A person asked for ${money(t.notional)}${n >= APPROVAL_CAP * 0.8 ? `, close to the ${usd(APPROVAL_CAP)} hard cap,` : ""} and the approver denied it with Face ID. Nothing around it explains an order this size.`,
      [ev("The approver denied it with Face ID.", "fraud"), sizeNote, isolated ? ev("No other activity explains it.", "neutral") : ev(describeWindow(w), "neutral"), scoreNote],
      "Ask the approver why they denied it and confirm with the account owner. Rotate the trade PIN if the owner didn't send it.",
      "the person who had to approve it said no, and nothing explains it.");
  }
  if (t.rule === "hard-cap") {
    return v("inconclusive", "medium",
      `A single request for ${money(t.notional)}, over the ${usd(APPROVAL_CAP)} hard cap. It could be a typo (an extra zero) or a test of the limit, and nothing around it says which.`,
      [ev(`Over the ${usd(APPROVAL_CAP)} hard cap.`, "fraud"), ev("No other attempt over the cap nearby.", "legitimate"), sizeNote, scoreNote],
      "Ask the account owner whether they meant to send it.",
      "one over-cap request on its own could be a typo or a test.");
  }
  if (burst) {
    const lead = w.requests.filter((r) => r.seconds_from_flagged < 0 && r.seconds_from_flagged >= -120);
    const fine = lead.filter((r) => r.outcome === "allowed").length;
    return v("inconclusive", "medium",
      `It came right after a burst (${burst.result.replace(/\.$/, "").toLowerCase()}), which looks automated. The guard stopped what broke the rules, but whether that script belongs to the owner isn't in the data.`,
      [ev(`${burst.result} That pace looks like a script.`, "fraud"), t.decision === "blocked" ? ev(`The guard blocked this one (${t.rule}).`, "neutral") : null,
        fine ? ev(`${fine} of the ${lead.length} requests just before it went through normally.`, "legitimate") : null, scoreNote],
      "Ask the account owner whether they run a script or bot on this account.",
      "a burst looks automated, but automation isn't fraud by itself.");
  }
  if (t.approval === "pending" || t.approval === "approving" || t.approval === "expired") {
    return v("inconclusive", "low",
      t.approval === "expired" ? "Nobody answered the Face ID request, so nobody checked this order and it never traded." : "It's still waiting for an approver, so a person hasn't looked at it yet.",
      [ev(t.approval === "expired" ? "The approval request expired unanswered." : "The approval request is still open.", "neutral"), sizeNote, scoreNote],
      t.approval === "expired" ? "Ask the account owner whether they sent it." : "Let an approver decide, then run the investigation again.",
      "no person has looked at it yet.");
  }
  if (t.decision === "blocked" && isolated) {
    return v("false_positive", "medium",
      `A one-off request the guard blocked (${t.rule}), with nothing else unusual within an hour. It reads like a slip, such as a typo or a wrong value, rather than an attack.`,
      [ev(`Blocked by the "${t.rule}" rule; nothing was traded.`, "neutral"), ev("No other blocked requests within an hour.", "legitimate"), scoreNote],
      "No action needed unless it happens again.",
      "a single slip with nothing suspicious around it.");
  }
  return v("inconclusive", "low", "The evidence doesn't point clearly either way.", [scoreNote, ev(describeWindow(w), "neutral"), sizeNote],
    "Have a person review the checks and the activity around it.", "the evidence doesn't settle it.");
}

const INTENT: Record<ToolName, (c: CaseFile) => string> = {
  get_transaction: () => "I'll start with the order itself: who sent it, what it asked for, and how far it got.",
  get_fraud_checks: (c) => `Next, I'll re-run the rule checks to see exactly which warning signs make up the score of ${c.tx.score}.`,
  get_policy: (c) => `The guard stopped it at the "${c.tx.rule}" rule, so let me read what that rule allows.`,
  get_activity_window: () => "One flag means less than a pattern, so let me look at everything in the hour before and after it.",
  get_account_baseline: () => "Last, I'll compare it with what's normal for this account.",
};
const INPUT: Record<ToolName, (c: CaseFile) => Record<string, unknown>> = {
  get_transaction: (c) => ({ transaction_id: c.tx.id }),
  get_fraud_checks: (c) => ({ transaction_id: c.tx.id }),
  get_policy: () => ({}),
  get_activity_window: (c) => ({ transaction_id: c.tx.id, minutes_before: 60, minutes_after: 60 }),
  get_account_baseline: (c) => ({ transaction_id: c.tx.id, hours: 72 }),
};

/** Walks the recipe step by step. Returns the verdict it emitted. `sleep` paces the run so a person can follow it (tests pass a no-op). */
export async function runDemo(c: CaseFile, recipe: Recipe, emit: Emit, sleep: Sleep): Promise<Verdict> {
  let seq = 0;
  const facts: Facts = {};
  const think = async (text: string) => {
    const id = `demo-${++seq}`;
    emit({ type: "thought_start", id, kind: "thinking" });
    const words = text.split(" ");
    for (let i = 0; i < words.length; i += 3) {
      emit({ type: "thought_delta", id, text: (i ? " " : "") + words.slice(i, i + 3).join(" ") });
      await sleep(45);
    }
    emit({ type: "thought_end", id });
    await sleep(250);
  };

  let carry = ""; // what the last tool showed, said together with the next intent
  const local = (n: StepTool): n is ToolName => n !== "submit_verdict" && (recipe.tools as readonly string[]).includes(n);
  for (const step of recipe.steps) {
    for (const name of step.tools) {
      if (!local(name)) continue;
      if (name === "get_policy" && c.tx.decision !== "blocked") continue; // the script only reads the policy when a rule stopped the order
      await think(`${carry}${carry ? " " : ""}${INTENT[name](c)}`);
      const id = `demo-call-${++seq}`, input = INPUT[name](c);
      emit({ type: "tool_call", id, name, input });
      const t0 = Date.now();
      await sleep(400 + ((seq * 137) % 450)); // a believable lookup time
      const r = runTool(name, input, c, recipe.tools);
      emit({ type: "tool_result", id, name, ok: r.ok, summary: r.summary, data: r.ok ? r.data : { error: r.error }, ms: Date.now() - t0 });
      if (!r.ok) { carry = `That lookup failed (${r.error}).`; continue; }
      if (name === "get_transaction") carry = describeOrder(c);
      if (name === "get_fraud_checks") { facts.checks = r.data as ChecksData; carry = describeChecks(c, facts.checks); }
      if (name === "get_policy") carry = `The "${c.tx.rule}" rule: ${RULE_MEANS[c.tx.rule ?? ""] ?? "see the policy"}.`;
      if (name === "get_activity_window") { facts.window = r.data as WindowData; carry = describeWindow(facts.window); }
      if (name === "get_account_baseline") { facts.baseline = r.data as BaselineData; carry = describeBaseline(facts.baseline); }
    }
  }
  const { because, ...verdict } = decide(c, facts);
  await think(`${carry}${carry ? " " : ""}That's enough to decide: ${because}`);
  emit({ type: "verdict", verdict });
  return verdict;
}
