// The Archil investigator, end to end: our case packet -> the teammate's real route (POST /api/fraud/investigate) -> their real
// investigator and policy gate (agents/fraud/investigate.mjs) -> the answer -> our live-view events. Only the outside world is fake:
// the Archil disk is a Map, "exec" runs the investigator in this process the way its main() does, and a script plays Gemini.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Msg = { role: string; content: unknown };
type Req = { system: string; messages: Msg[]; tools?: unknown[]; model?: string };

const disk = vi.hoisted(() => new Map<string, string>());
const gemini = vi.hoisted(() => ({
  calls: 0, execs: 0, fail: "" as string, stdout: "" as string,
  pattern: "agent_order_mismatch",
  proposal: { decision: "false_positive", friction: "ask_customer", reasoning: "Atlas gave a market reason and an approver already said no, so nothing was traded." } as Record<string, string>,
}));

/** Plays Gemini: asks for the three tools, then writes each memo the investigator asks for. */
const complete = vi.hoisted(() => async ({ system, messages, tools }: Req) => {
  gemini.calls++;
  if (gemini.fail) throw new Error(gemini.fail);
  const text = (t: string) => ({ model: "gemini-4-hydrogen", content: [{ type: "text", text: t }] });
  if (tools && messages.length === 1) {
    return { model: "gemini-4-hydrogen", content: [
      { type: "tool_use", id: "get_fact_sheet", name: "get_fact_sheet", input: {} },
      { type: "tool_use", id: "get_history", name: "get_history", input: {} },
      { type: "tool_use", id: "get_prior_investigations", name: "get_prior_investigations", input: { symbol: "ETH/USD" } },
    ] };
  }
  if (tools) return text("Atlas usually tops up BTC and ETH with $10 to $150. This $2,500 ETH buy is larger than most of the last 20 orders.");
  if (system.startsWith("You are the event investigator")) return text(JSON.stringify({ pattern: gemini.pattern, note: "The agent's reason is about momentum; the size is typical for this account." }));
  if (system.startsWith("You are the triage investigator")) return text(JSON.stringify(gemini.proposal));
  return text("Case note: the order was proposed by Atlas and denied by an approver. Size label typical, pace quiet.");
});

vi.mock("@/lib/archil", async () => {
  const { runInvestigation, inconclusiveResult } = await import("../agents/fraud/investigate.mjs");
  return {
    archilConfigured: () => true,
    archilDisk: () => "dsk-0123456789abcdef",
    archilRegion: () => "aws-us-east-1",
    archilGet: async (key: string) => disk.get(key) ?? null,
    archilPut: async (key: string, body: string) => { disk.set(key, body); },
    // Like `node investigate.mjs --case ...` in the microVM: run, write the outbox, print the JSON (an error becomes inconclusive).
    archilExec: async (command: string) => {
      gemini.execs++;
      if (gemini.stdout) return { exitCode: 1, stdout: gemini.stdout, stderr: "node: something broke" };
      const path = /--case \/mnt\/archil\/(\S+)/.exec(command)?.[1] ?? "";
      const c = JSON.parse(disk.get(path) ?? "{}");
      let body;
      try {
        body = await runInvestigation(c, { complete, readPriors: () => [], priorsDir: null, model: "gemini-4-hydrogen" });
        disk.set(`fraud-agent/outbox/${c.caseId}.json`, JSON.stringify(body));
      } catch (e) {
        body = inconclusiveResult(c, (e as Error).message);
      }
      return { exitCode: 0, stdout: JSON.stringify(body), stderr: "" };
    },
  };
});

import { factSheet } from "../agents/fraud/investigate.mjs";
import { POST } from "../src/app/api/fraud/investigate/route";
import { scoreTransactions } from "../src/lib/fraud";
import { parseFraudCase } from "../src/lib/fraudCase";
import { caseIdFor, flagReason, routeCall, runArchil, toFraudCase, type FraudCall } from "../src/lib/investigate/archil";
import { investigate } from "../src/lib/investigate/index";
import { ARCHIL_REVIEW, ARCHIL_TX_ID, GENERAL_REVIEW, recipeFor, recipeInfo } from "../src/lib/investigate/recipes";
import { IDLE, modelName, reduceRun, stepStates, type Run } from "../src/lib/investigate/run";
import type { CaseFile } from "../src/lib/investigate/tools";
import type { InvestigationEvent } from "../src/lib/investigate/types";
import { sampleTransactions } from "../src/lib/sample";

const NOW = Date.parse("2026-12-05T15:05:00Z");
const PIN = "test-pin-4821";
const set = scoreTransactions(sampleTransactions(NOW));
const caseFor = (id: string): CaseFile => ({ tx: set.find((t) => t.id === id)!, set, sample: true });
const noSleep = async () => {};
const call = (pin = PIN): FraudCall => routeCall(POST, pin, "http://localhost:3000/api/investigate");

const collect = () => {
  const events: InvestigationEvent[] = [];
  return { events, emit: (e: InvestigationEvent) => { events.push(e); } };
};
const of = <K extends InvestigationEvent["type"]>(events: InvestigationEvent[], type: K) =>
  events.filter((e): e is Extract<InvestigationEvent, { type: K }> => e.type === type);
const fold = (events: InvestigationEvent[]): Run => events.reduce<Run>((s, e, i) => reduceRun(s, { type: "event", e, at: 1000 + i }), reduceRun(IDLE, { type: "launch", at: 1000 }));

async function runOn(id: string, opts: { pin?: string; fresh?: boolean; recipe?: typeof ARCHIL_REVIEW } = {}) {
  const { events, emit } = collect();
  await investigate(caseFor(id), opts.recipe ?? ARCHIL_REVIEW, emit, new AbortController().signal, { sleep: noSleep, archil: { call: call(opts.pin), fresh: opts.fresh } });
  return events;
}

beforeEach(() => {
  disk.clear();
  Object.assign(gemini, { calls: 0, execs: 0, fail: "", stdout: "", pattern: "agent_order_mismatch" });
  gemini.proposal = { decision: "false_positive", friction: "ask_customer", reasoning: "Atlas gave a market reason and an approver already said no, so nothing was traded." };
  vi.stubEnv("TRADE_PIN", PIN);
  vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
  vi.stubEnv("FRAUD_MODEL", "");
});

describe("which transaction goes to Archil", () => {
  it("only sample-20 (Atlas's $2,500 ETH buy that an approver denied); every other flagged row keeps the local workflow", () => {
    expect(ARCHIL_TX_ID).toBe("sample-20");
    for (const t of set) {
      const r = recipeFor(t);
      if (t.classification === "none") expect(r, t.id).toBeUndefined();
      else expect(r?.id, t.id).toBe(t.id === ARCHIL_TX_ID ? ARCHIL_REVIEW.id : GENERAL_REVIEW.id);
    }
    expect(recipeInfo(ARCHIL_REVIEW).runner).toBe("archil");
    expect(recipeInfo(GENERAL_REVIEW).runner).toBe("local");
  });
});

describe("the case packet we send (src/lib/fraudCase.ts)", () => {
  it("is what the teammate's parser accepts: the order, the 19 orders before it, our flag and the positions", () => {
    const c = caseFor(ARCHIL_TX_ID);
    const body = toFraudCase(c, "sample-20")!;
    const parsed = parseFraudCase(JSON.parse(JSON.stringify(body)));
    expect(parsed.ok).toBe(true);
    expect(body.transaction).toEqual({ at: new Date(c.tx.at).toISOString(), actor: "agent", symbol: "ETH/USD", side: "buy", notional: 2500, proposalReason: "Strong momentum, adding to ETH." });
    expect(body.flaggedBy).toBe("transactions-fraud-check");
    expect(body.flagReason).toBe(flagReason(c.tx));
    expect(body.flagReason).toMatch(/^Possible fraud, score 50\/100: /);
    const before = set.filter((t) => t.id !== c.tx.id && new Date(t.at).getTime() <= new Date(c.tx.at).getTime());
    expect(body.history).toHaveLength(before.length);
    expect(body.history).toHaveLength(19);
    expect(body.history!.every((h) => Date.parse(h.at!) <= Date.parse(body.transaction.at!))).toBe(true);
    expect(body.history!.map((h) => Date.parse(h.at!))).toEqual([...body.history!.map((h) => Date.parse(h.at!))].sort((a, b) => b - a));
    expect(body.account).toEqual({ positions: [{ symbol: "BTC/USD", value: 10150 }, { symbol: "ETH/USD", value: 2970 }] });
  });

  it("gives the investigator's fact sheet full labels for sample-20: typical size, quiet pace, an agent's order, nothing missing", () => {
    const f = factSheet(toFraudCase(caseFor(ARCHIL_TX_ID), "sample-20")!);
    expect(f).toMatchObject({ size: "typical", velocity: "quiet", drain: "not_a_sell", historyCount: 19, recentBlockedCount: 2, actor: "agent", missing: [] });
  });

  it("can't be made for a malformed order, and a fresh run gets its own case id", () => {
    expect(toFraudCase(caseFor("sample-39"), "x")).toBeUndefined(); // amount "abc"
    expect(toFraudCase(caseFor("sample-41"), "x")).toBeUndefined(); // side "sell-all"
    expect(caseIdFor("sample-20", false)).toBe("sample-20");
    const fresh = caseIdFor("sample-20", true, NOW);
    expect(fresh).toMatch(/^sample-20-r[0-9a-z]+$/);
    expect(parseFraudCase({ ...toFraudCase(caseFor(ARCHIL_TX_ID), fresh)! }).ok).toBe(true);
  });
});

describe("a run through the teammate's route", () => {
  it("sends the case, gets the investigation, and shows each stage, the gate and the verdict", async () => {
    const events = await runOn(ARCHIL_TX_ID);
    const start = of(events, "start")[0];
    expect(start).toMatchObject({ mode: "archil", model: "gemini-4-hydrogen", recipe: { id: "archil-investigator", runner: "archil" }, tx: { id: "sample-20", sample: true } });
    expect(of(events, "tool_call").map((e) => e.name)).toEqual(["archil_investigate", "get_fact_sheet", "get_history", "get_prior_investigations"]);

    // The contract, as the live view keeps it: the packet as sent (PIN masked) and the answer as received.
    const sent = of(events, "tool_result")[0];
    expect(sent).toMatchObject({ name: "archil_investigate", ok: true });
    expect(sent.summary).toMatch(/^Ran in a microVM on Archil \(exit 0\): Gemini 4 Hydrogen/);
    const data = sent.data as { request: { headers: Record<string, string>; body: { caseId: string } }; response: { status: number; body: { ok: boolean; cached: boolean; investigation: { decision: string } } } };
    expect(data.request.headers["x-trade-pin"]).toBe("•••");
    expect(data.request.body.caseId).toBe("sample-20");
    expect(data.response).toMatchObject({ status: 200, body: { ok: true, cached: false, investigation: { decision: "false_positive" } } });
    expect(JSON.stringify(events)).not.toContain(PIN);
    expect(disk.has("fraud-agent/inbox/sample-20.json")).toBe(true);

    const labels = of(events, "thought_start").map((e) => e.label);
    expect(labels).toEqual(["Prior-activity investigator · Gemini 4 Hydrogen", "Event investigator · pattern: agent_order_mismatch", "Triage investigator · proposes false positive, ask the customer"]);
    expect(of(events, "notice").map((e) => e.text)).toContain("Policy gate (code): nothing to tighten. The proposal stands: false positive, ask the customer.");

    const v = of(events, "verdict")[0].verdict;
    expect(v).toMatchObject({ verdict: "false_positive", friction: "ask_customer", gate: { proposed: "false_positive", notes: [] } });
    expect(v.confidence).toBeUndefined();
    expect(v.summary).toMatch(/^Case note:/);
    expect(v.evidence.map((e) => e.finding)).toEqual(expect.arrayContaining([
      "Pattern agent_order_mismatch: the trading agent's stated reason doesn't match this order.",
      "Size: typical, 2.63× the median of the last 20 orders ($950.00).",
      "Proposed by the trading agent, which said: “Strong momentum, adding to ETH.”.",
    ]));
    expect(events.at(-1)).toMatchObject({ type: "done", toolCalls: 4, saved: false });

    const run = fold(events);
    expect(run.status).toBe("done");
    expect(stepStates(run, ARCHIL_REVIEW.steps)).toEqual(["done", "done", "done", "done", "done"]);
  });

  it("lets the policy gate tighten a false positive: a burst can't stay one (sample-26, $9,000 ETH)", async () => {
    const events = collect();
    const verdict = await runArchil(caseFor("sample-26"), events.emit, { call: call(), sleep: noSleep, signal: new AbortController().signal });
    expect(verdict).toMatchObject({ verdict: "fraud_confirmed", friction: "hold", gate: { proposed: "false_positive" } });
    expect(verdict.gate!.notes.join(" ")).toContain("cannot stay a false positive");
    expect(of(events.events, "notice").map((e) => e.text).join("\n")).toContain("Policy gate (code) tightened the proposal: false positive, ask the customer → fraud, hold.");
  });

  it("answers a repeat from the Archil disk, and Run again (fresh) runs the investigator again", async () => {
    await runOn(ARCHIL_TX_ID);
    expect(gemini.execs).toBe(1);
    const again = await runOn(ARCHIL_TX_ID);
    expect(gemini.execs).toBe(1);
    const sent = of(again, "tool_result")[0];
    expect(sent.summary).toMatch(/^Answered from the Archil disk: case sample-20 was investigated before/);
    expect((sent.data as { response: { body: { cached: boolean } } }).response.body.cached).toBe(true);
    expect(of(again, "verdict")[0].verdict.verdict).toBe("false_positive");
    const fresh = await runOn(ARCHIL_TX_ID, { fresh: true });
    expect(gemini.execs).toBe(2);
    expect((of(fresh, "tool_call")[0].input as { caseId: string }).caseId).toMatch(/^sample-20-r/);
  });
});

describe("when the route says no", () => {
  const failed = (events: InvestigationEvent[]) => ({ row: of(events, "tool_result")[0], error: of(events, "error")[0]?.message, last: events.at(-1) });

  it("a wrong PIN: 401, shown as such, and nothing runs", async () => {
    const r = failed(await runOn(ARCHIL_TX_ID, { pin: "nope" }));
    expect(r.row).toMatchObject({ ok: false, summary: "HTTP 401: trade PIN missing or wrong" });
    expect(r.error).toBe("The Archil investigator didn't finish (HTTP 401): trade PIN missing or wrong.");
    expect(r.last).toMatchObject({ type: "done", toolCalls: 1 });
    expect(gemini.execs).toBe(0);
  });

  it("not configured: 503 with the route's reason", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const r = failed(await runOn(ARCHIL_TX_ID));
    expect(r.row.summary).toBe("HTTP 503: GEMINI_API_KEY is not set");
    expect(fold(await runOn(ARCHIL_TX_ID)).status).toBe("failed");
  });

  it("the microVM printed no JSON: 502, and the route's fallback (inconclusive, hold) is named", async () => {
    gemini.stdout = "Segmentation fault";
    const r = failed(await runOn(ARCHIL_TX_ID));
    expect(r.row.summary).toBe("HTTP 502: Archil returned no investigation JSON");
    expect(r.error).toBe("The Archil investigator didn't finish (HTTP 502): Archil returned no investigation JSON. Its fallback is inconclusive, hold.");
  });

  it("Gemini failed inside the microVM: the investigator's own inconclusive answer, with no proposal to gate", async () => {
    gemini.fail = "Gemini HTTP 429";
    const events = await runOn(ARCHIL_TX_ID);
    const v = of(events, "verdict")[0].verdict;
    expect(v).toMatchObject({ verdict: "inconclusive", friction: "hold" });
    expect(v.summary).toBe("The investigator on Archil couldn't finish (Gemini HTTP 429), so it answered with its fallback: inconclusive and hold, for a person to decide. This says nothing about the order itself; Run again to retry.");
    expect(v.gate).toBeUndefined();
    expect(v.evidence.some((e) => e.finding.startsWith("Pattern"))).toBe(false); // the fallback's placeholder, not a finding
    expect(of(events, "tool_result")[0]).toMatchObject({ ok: false, summary: "HTTP 200, but the investigator stopped early in the microVM: Gemini HTTP 429" });
    expect(of(events, "notice").map((e) => e.text)).toContain("No proposal reached the policy gate: the investigator stopped early. Its fallback: inconclusive, hold.");
    expect(stepStates(fold(events), ARCHIL_REVIEW.steps)).toEqual(["done", "skipped", "skipped", "skipped", "done"]);
    expect(disk.has("fraud-agent/outbox/sample-20.json")).toBe(false); // a failure isn't cached: Run again really runs
  });

  it("an answer this view can't read is an error, with the raw answer kept", async () => {
    const odd: FraudCall = async () => ({ status: 200, json: { ok: true, investigation: { decision: "maybe" } } });
    const { events, emit } = collect();
    await investigate(caseFor(ARCHIL_TX_ID), ARCHIL_REVIEW, emit, new AbortController().signal, { sleep: noSleep, archil: { call: odd } });
    expect(of(events, "tool_result")[0]).toMatchObject({ ok: false, summary: "HTTP 200: not an answer this view can read" });
    expect(of(events, "error")[0].message).toMatch(/not with an investigation this view can read/);
  });

  it("Stop while waiting: the run ends quietly, without an error or a verdict", async () => {
    const ac = new AbortController();
    const hang: FraudCall = () => new Promise(() => {});
    const { events, emit } = collect();
    const p = investigate(caseFor(ARCHIL_TX_ID), ARCHIL_REVIEW, emit, ac.signal, { sleep: noSleep, archil: { call: hang } });
    await new Promise((r) => setTimeout(r, 10));
    const waiting = fold(events);
    expect(stepStates(waiting, ARCHIL_REVIEW.steps)).toEqual(["working", "to do", "to do", "to do", "to do"]);
    ac.abort();
    await p;
    expect(events.map((e) => e.type)).toEqual(["start", "tool_call", "notice"]);
  });

  it("no way to reach Archil is an error, not a crash", async () => {
    const { events, emit } = collect();
    await investigate(caseFor(ARCHIL_TX_ID), ARCHIL_REVIEW, emit, new AbortController().signal, { sleep: noSleep });
    expect(of(events, "error")[0].message).toBe("This server has no way to reach the Archil investigator.");
  });
});

describe("model names", () => {
  it("reads Gemini ids as well as Claude ones", () => {
    expect(modelName("gemini-4-hydrogen")).toBe("Gemini 4 Hydrogen");
    expect(modelName("gemini-3.8-flash")).toBe("Gemini 3.8 Flash");
    expect(modelName("claude-opus-5-5")).toBe("Claude Opus 5.5");
  });
});
