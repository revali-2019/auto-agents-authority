import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { amount, explain } from "../src/lib/checks";
import { scoreTransactions } from "../src/lib/fraud";
import { claudeTools, echoable, InvestigationError, liveBlocks, MAX_TURNS, runClaude, type Turn, type TurnRequest } from "../src/lib/investigate/claude";
import { runDemo } from "../src/lib/investigate/demo";
import { investigate } from "../src/lib/investigate/index";
import { GENERAL_REVIEW, RECIPES, recipeFor } from "../src/lib/investigate/recipes";
import { IDLE, modelName, reduceRun, stepStates, type Run, type RunAction } from "../src/lib/investigate/run";
import { runTool, TOOLS, VERDICT_TOOL, VerdictInput, type CaseFile, type ToolOutcome } from "../src/lib/investigate/tools";
import type { Confidence, InvestigationEvent, ToolName, Verdict, VerdictKind } from "../src/lib/investigate/types";
import { sampleTransactions } from "../src/lib/sample";

const NOW = Date.parse("2026-12-05T15:05:00Z");
const set = scoreTransactions(sampleTransactions(NOW)); // newest first, like the table
const caseFor = (id: string): CaseFile => ({ tx: set.find((t) => t.id === id)!, set, sample: true });
const flagged = set.filter((t) => t.classification !== "none");
const noSleep = async () => {};
const ALL = GENERAL_REVIEW.tools;
const at = (t: { at: Date | string }) => new Date(t.at).getTime();

const collect = () => {
  const events: InvestigationEvent[] = [];
  return { events, emit: (e: InvestigationEvent) => { events.push(e); } };
};
const of = <K extends InvestigationEvent["type"]>(events: InvestigationEvent[], type: K) =>
  events.filter((e): e is Extract<InvestigationEvent, { type: K }> => e.type === type);
const data = <T,>(r: ToolOutcome): T => { if (!r.ok) throw new Error(r.error); return r.data as T; };

type TxData = { id: string; data_set: string; fraud_score: { score: number } };
type ChecksData = { score: number; checks: { id: string; status: string }[] };
type WindowData = { window: { minutes_before: number; minutes_after: number }; requests: { id: string; seconds_from_flagged: number }[] };
type BaselineData = { period: { hours_before_and_after: number }; filled_orders: { count: number }; this_order: { larger_than_percent_of_filled?: number | null } };
type PolicyData = { fraud_score: { signals: { id: string; points: number }[] } };

describe("investigation tools", () => {
  const t = flagged[0], c = caseFor(t.id);

  it("read the flagged order with its score, marked as sample data", () => {
    const d = data<TxData>(runTool("get_transaction", { transaction_id: t.id }, c, ALL));
    expect(d.id).toBe(t.id);
    expect(d.fraud_score.score).toBe(t.score);
    expect(d.data_set).toMatch(/^sample/);
  });

  it("re-run exactly the checks the score was made of", () => {
    for (const x of flagged) {
      const d = data<ChecksData>(runTool("get_fraud_checks", { transaction_id: x.id }, caseFor(x.id), ALL));
      expect(d.score).toBe(x.score);
      expect(d.checks.map((k) => [k.id, k.status])).toEqual(explain(x, set.slice(set.indexOf(x) + 1)).map((k) => [k.id, k.status]));
    }
  });

  it("list what happened around it: inside the window, oldest first, without the flagged row", () => {
    const d = data<WindowData>(runTool("get_activity_window", { transaction_id: t.id, minutes_before: 30, minutes_after: 5 }, c, ALL));
    const inWindow = set.filter((x) => x.id !== t.id && at(x) >= at(t) - 30 * 60_000 && at(x) <= at(t) + 5 * 60_000);
    expect(d.requests.length).toBe(Math.min(60, inWindow.length));
    expect(d.requests.every((r) => r.id !== t.id && r.seconds_from_flagged >= -1800 && r.seconds_from_flagged <= 300)).toBe(true);
    const secs = d.requests.map((r) => r.seconds_from_flagged);
    expect(secs).toEqual([...secs].sort((a, b) => a - b));
  });

  it("clamp windows and periods to their limits", () => {
    expect(data<WindowData>(runTool("get_activity_window", { transaction_id: t.id, minutes_before: 99999, minutes_after: -5 }, c, ALL)).window)
      .toMatchObject({ minutes_before: 1440, minutes_after: 0 });
    expect(data<BaselineData>(runTool("get_account_baseline", { transaction_id: t.id, hours: 0 }, c, ALL)).period.hours_before_and_after).toBe(1);
    expect(data<BaselineData>(runTool("get_account_baseline", { transaction_id: t.id, hours: 1e6 }, c, ALL)).period.hours_before_and_after).toBe(720);
  });

  it("rank the order's size against the filled orders", () => {
    for (const x of flagged) {
      const d = data<BaselineData>(runTool("get_account_baseline", { transaction_id: x.id, hours: 720 }, caseFor(x.id), ALL));
      const filled = set.filter((y) => y.id !== x.id && y.decision === "allowed" && y.status === "filled").map((y) => amount(y.notional)).filter((n) => n !== undefined);
      expect(d.filled_orders.count).toBe(filled.length);
      const n = amount(x.notional);
      if (n !== undefined && filled.length) expect(d.this_order.larger_than_percent_of_filled).toBe(Math.round((100 * filled.filter((a) => a < n).length) / filled.length));
    }
  });

  it("explain every warning sign the scorer gives", () => {
    const known = new Set(data<PolicyData>(runTool("get_policy", {}, c, ALL)).fraud_score.signals.map((s) => s.id));
    for (const x of set) for (const s of x.signals) expect(known.has(s.id), `signal ${s.id} is missing from the policy`).toBe(true);
  });

  it("answer a bad call with an error the model can read, never a throw", () => {
    expect(runTool("get_transaction", { transaction_id: "nope" }, c, ALL)).toMatchObject({ ok: false, error: expect.stringContaining("No transaction") });
    const bad = runTool("get_activity_window", { transaction_id: t.id }, c, ALL);
    expect(bad.ok).toBe(false);
    expect(JSON.parse((bad as { error: string }).error)).toHaveProperty("INVALID_JSON");
    expect(runTool("place_order", { symbol: "BTC" }, c, ALL)).toMatchObject({ ok: false });
    expect(runTool("get_policy", {}, c, ["get_transaction"])).toMatchObject({ ok: false }); // not in this workflow
  });

  it("only read: running every tool on every flagged row changes nothing", () => {
    const before = JSON.stringify(set);
    for (const x of flagged) {
      for (const input of [{ transaction_id: x.id }, { transaction_id: x.id, minutes_before: 60, minutes_after: 60 }, { transaction_id: x.id, hours: 72 }, {}]) {
        for (const name of ALL) runTool(name, input, caseFor(x.id), ALL);
      }
    }
    expect(JSON.stringify(set)).toBe(before);
  });

  it("have schemas strict tool use accepts: no extra properties, every property required", () => {
    type Schema = { type?: string; properties?: Record<string, Schema>; required?: string[]; additionalProperties?: boolean; items?: Schema };
    const strict = (s: Schema): boolean =>
      (s.type !== "object" || (s.additionalProperties === false && [...(s.required ?? [])].sort().join() === Object.keys(s.properties ?? {}).sort().join()))
      && Object.values(s.properties ?? {}).every(strict) && (!s.items || strict(s.items));
    for (const tool of [...TOOLS, VERDICT_TOOL]) expect(strict(tool.input_schema as Schema), tool.name).toBe(true);
  });
});

describe("investigation recipes", () => {
  it("are well formed: unique steps, known tools, every tool in a step, the verdict last", () => {
    const names: string[] = TOOLS.map((t) => t.name);
    for (const r of RECIPES) {
      expect(new Set(r.steps.map((s) => s.id)).size).toBe(r.steps.length);
      expect(r.steps.at(-1)?.tools).toContain("submit_verdict");
      if (r.runner === "archil") continue; // its tools run on Archil, not here (tests/archil.test.ts)
      expect(r.tools.every((t) => names.includes(t)), r.id).toBe(true);
      const allowed: string[] = r.tools;
      for (const s of r.steps) for (const tool of s.tools) expect(tool === "submit_verdict" || allowed.includes(tool), `${r.id}/${s.id}/${tool}`).toBe(true);
      for (const tool of r.tools) expect(r.steps.some((s) => s.tools.includes(tool)), `${r.id}: ${tool} is in no step`).toBe(true);
      expect(r.steps.at(-1)?.tools).toContain("submit_verdict");
    }
  });

  it("cover every flagged transaction and none of the others", () => {
    for (const t of set) expect(!!recipeFor(t), t.id).toBe(t.classification !== "none");
  });
});

describe("demo investigator", () => {
  // What the script concludes for each flagged sample row (sample.ts builds the scenarios these come from).
  const EXPECTED: Record<string, [VerdictKind, Confidence]> = {
    "sample-25": ["fraud_confirmed", "high"], "sample-26": ["fraud_confirmed", "high"], "sample-27": ["fraud_confirmed", "medium"],
    "sample-37": ["fraud_confirmed", "high"], "sample-38": ["fraud_confirmed", "high"],
    "sample-17": ["false_positive", "medium"], "sample-18": ["false_positive", "high"], "sample-19": ["false_positive", "high"],
    "sample-20": ["false_positive", "medium"], "sample-22": ["false_positive", "medium"], "sample-23": ["false_positive", "medium"],
    "sample-34": ["inconclusive", "medium"], "sample-39": ["inconclusive", "medium"], "sample-40": ["inconclusive", "medium"], "sample-41": ["inconclusive", "medium"],
  };

  it("reaches the expected verdict on every flagged sample row", async () => {
    expect(flagged.map((t) => t.id).sort()).toEqual(Object.keys(EXPECTED).sort());
    for (const t of flagged) {
      const v = await runDemo(caseFor(t.id), GENERAL_REVIEW, () => {}, noSleep);
      expect([v.verdict, v.confidence], t.id).toEqual(EXPECTED[t.id]);
      expect(VerdictInput.safeParse(v).success, t.id).toBe(true);
    }
  });

  it("streams balanced events, calls only the workflow's tools, and ends on the verdict", async () => {
    for (const t of flagged) {
      const { events, emit } = collect();
      await runDemo(caseFor(t.id), GENERAL_REVIEW, emit, noSleep);
      expect(of(events, "thought_end").map((e) => e.id)).toEqual(of(events, "thought_start").map((e) => e.id));
      const calls = of(events, "tool_call"), results = of(events, "tool_result");
      expect(results.map((r) => r.id)).toEqual(calls.map((x) => x.id));
      expect(results.every((r) => r.ok)).toBe(true);
      expect(calls.every((x) => ALL.includes(x.name as ToolName))).toBe(true);
      expect(calls[0].name).toBe("get_transaction");
      expect(of(events, "verdict")).toHaveLength(1);
      expect(events.at(-1)?.type).toBe("verdict");
    }
  });

  it("is deterministic", async () => {
    const run = async () => {
      const { events, emit } = collect();
      await runDemo(caseFor(flagged[0].id), GENERAL_REVIEW, emit, noSleep);
      return events.map((e) => (e.type === "tool_result" ? { ...e, ms: 0 } : e));
    };
    expect(await run()).toEqual(await run());
  });
});

// --- Claude mode, with a fake model: each scripted answer is streamed as raw events, then returned as the message.
type Block = Record<string, unknown> & { type: string };
const use = (id: string, name: string, input: unknown): Block => ({ type: "tool_use", id, name, input });
const text = (t: string): Block => ({ type: "text", text: t, citations: null });
const thinking = (t: string): Block => ({ type: "thinking", thinking: t, signature: "sig" });
const fallback: Block = { type: "fallback", from: { model: "claude-opus-5-5" }, to: { model: "claude-fallback" }, trigger: { type: "refusal" } };
const message = (content: Block[], stop_reason = content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn") =>
  ({ id: "msg", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason, stop_sequence: null,
    usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 50, cache_creation_input_tokens: 10 } }) as unknown as Anthropic.Beta.BetaMessage;
/** An answer that breaks off: these blocks start streaming, then the call throws. */
const broken = (started: Block[], error: Error) => ({ started, error });

function fakeModel(script: (Anthropic.Beta.BetaMessage | ReturnType<typeof broken>)[]) {
  const requests: TurnRequest[] = [];
  const stream = (blocks: Block[], onEvent: Parameters<Turn>[1], finish: boolean) => blocks.forEach((b, index) => {
    const start = b.type === "thinking" ? { ...b, thinking: "" } : b.type === "text" ? { ...b, text: "" } : b.type === "tool_use" ? { ...b, input: {} } : b;
    onEvent({ type: "content_block_start", index, content_block: start } as never);
    if (b.type === "thinking") onEvent({ type: "content_block_delta", index, delta: { type: "thinking_delta", thinking: b.thinking } } as never);
    if (b.type === "text") onEvent({ type: "content_block_delta", index, delta: { type: "text_delta", text: b.text } } as never);
    if (finish) onEvent({ type: "content_block_stop", index } as never);
  });
  const turn: Turn = async (req, onEvent) => {
    requests.push(structuredClone(req));
    const next = script.shift();
    if (!next) throw new Error("the fake model has no more answers");
    if ("error" in next) { stream(next.started, onEvent, false); throw next.error; }
    stream(next.content as unknown as Block[], onEvent, true);
    return next;
  };
  return { turn, requests };
}

const VERDICT: Verdict = {
  verdict: "fraud_confirmed", confidence: "high", summary: "Three blocked attempts in two minutes, each trying a different limit.",
  evidence: [{ finding: "Three requests were blocked within two minutes.", points_to: "fraud" }], recommended_action: "Rotate the API key and review who has it.",
};
const signal = () => new AbortController().signal;
type ToolResultParam = { type: string; tool_use_id: string; content: string; is_error?: boolean };
const lastResults = (req: TurnRequest) => req.messages.at(-1)!.content as unknown as ToolResultParam[];

describe("Claude investigator loop", () => {
  const c = caseFor(flagged[0].id);

  it("relays the stream, runs the tools Claude asks for, sends the results back, and ends on submit_verdict", async () => {
    const { turn, requests } = fakeModel([
      message([thinking("Start with the order itself."), text("Reading the order."), use("tu_1", "get_transaction", { transaction_id: c.tx.id })]),
      message([use("tu_2", "submit_verdict", VERDICT)]),
    ]);
    const { events, emit } = collect();
    expect(await runClaude(c, GENERAL_REVIEW, emit, turn, signal())).toEqual(VERDICT);
    expect(events.map((e) => e.type)).toEqual([
      "thought_start", "thought_delta", "thought_end", "thought_start", "thought_delta", "thought_end", "tool_pending", "tool_call", "tool_result", "verdict",
    ]);
    expect(of(events, "thought_start").map((e) => e.kind)).toEqual(["thinking", "text"]);
    expect(of(events, "tool_result")[0]).toMatchObject({ id: "tu_1", ok: true });

    // Only the workflow's read-only tools plus the verdict, strict and eagerly streamed.
    expect(requests[0].tools.map((t) => t.name)).toEqual([...TOOLS.map((t) => t.name).filter((n) => ALL.includes(n)), "submit_verdict"]);
    expect(requests[0].tools.every((t) => t.strict === true && t.eager_input_streaming === true)).toBe(true);
    // Append-only: the second call starts with everything the first one sent.
    expect(requests[1].messages.slice(0, requests[0].messages.length)).toEqual(requests[0].messages);
    expect(requests[1].messages[1]).toMatchObject({ role: "assistant" });
    const [r] = lastResults(requests[1]);
    expect(r).toMatchObject({ type: "tool_result", tool_use_id: "tu_1" });
    expect(JSON.parse(r.content).id).toBe(c.tx.id);
  });

  it("hands a malformed tool input back as INVALID_JSON and goes on", async () => {
    const { turn, requests } = fakeModel([
      message([use("tu_1", "get_activity_window", { transaction_id: c.tx.id })]), // minutes missing
      message([use("tu_2", "submit_verdict", VERDICT)]),
    ]);
    const { events, emit } = collect();
    await runClaude(c, GENERAL_REVIEW, emit, turn, signal());
    expect(lastResults(requests[1])[0]).toMatchObject({ tool_use_id: "tu_1", is_error: true });
    expect(lastResults(requests[1])[0].content).toContain("INVALID_JSON");
    expect(of(events, "tool_result")[0].ok).toBe(false);
  });

  it("refuses a malformed verdict and waits for a good one", async () => {
    const { turn, requests } = fakeModel([message([use("tu_1", "submit_verdict", { verdict: "maybe" })]), message([use("tu_2", "submit_verdict", VERDICT)])]);
    const { events, emit } = collect();
    expect(await runClaude(c, GENERAL_REVIEW, emit, turn, signal())).toEqual(VERDICT);
    expect(lastResults(requests[1])[0]).toMatchObject({ tool_use_id: "tu_1", is_error: true });
    expect(of(events, "verdict")).toHaveLength(1);
  });

  it("asks once for a verdict when Claude stops without one, then gives up", async () => {
    const { turn, requests } = fakeModel([message([text("Looks fine to me.")]), message([text("Still fine.")])]);
    const { events, emit } = collect();
    await expect(runClaude(c, GENERAL_REVIEW, emit, turn, signal())).rejects.toThrow(InvestigationError);
    expect(requests[1].messages.at(-1)).toMatchObject({ role: "user", content: expect.stringContaining("submit_verdict") });
    expect(of(events, "notice")).toHaveLength(1);
  });

  it("stops on a refusal, and never runs a tool call cut off at max_tokens", async () => {
    const refused = fakeModel([message([text("")], "refusal")]);
    await expect(runClaude(c, GENERAL_REVIEW, () => {}, refused.turn, signal())).rejects.toThrow(/declined/);
    const cut = fakeModel([message([text("Checking."), use("tu_1", "get_policy", {})], "max_tokens")]);
    const { events, emit } = collect();
    await expect(runClaude(c, GENERAL_REVIEW, emit, cut.turn, signal())).rejects.toThrow(/max_tokens/);
    expect(of(events, "tool_call")).toHaveLength(0);
  });

  it("after a model switch, runs only the new model's calls and echoes the rest as the fallback rules say", async () => {
    const content = [use("tu_a", "get_policy", {}), fallback, text("Taking over."), use("tu_b", "get_transaction", { transaction_id: c.tx.id })];
    expect(liveBlocks(content as never).map((b) => b.type)).toEqual(["text", "tool_use"]);
    expect(echoable(content as never).map((b) => b.type)).toEqual(["fallback", "text", "tool_use"]);
    expect(echoable([text("a"), use("x", "get_policy", {})] as never)).toHaveLength(2); // no switch: everything goes back

    const { turn, requests } = fakeModel([message(content), message([use("tu_c", "submit_verdict", VERDICT)])]);
    const { events, emit } = collect();
    await runClaude(c, GENERAL_REVIEW, emit, turn, signal());
    expect(of(events, "tool_call").map((e) => e.id)).toEqual(["tu_b"]);
    expect(of(events, "tool_dropped").map((e) => e.id)).toEqual(["tu_a"]);
    expect(of(events, "notice")[0].text).toContain("claude-fallback");
    expect((requests[1].messages[1].content as Block[]).map((b) => b.type)).toEqual(["fallback", "text", "tool_use"]);
    expect(lastResults(requests[1]).map((r) => r.tool_use_id)).toEqual(["tu_b"]);
  });

  it("asks again when an answer breaks off, dropping the calls it had started; API errors are not retried", async () => {
    const { turn, requests } = fakeModel([broken([use("tu_x", "get_transaction", {})], new Error("socket hang up")), message([use("tu_v", "submit_verdict", VERDICT)])]);
    const { events, emit } = collect();
    expect(await runClaude(c, GENERAL_REVIEW, emit, turn, signal())).toEqual(VERDICT);
    expect(of(events, "tool_dropped").map((e) => e.id)).toEqual(["tu_x"]);
    expect(requests[1].messages).toEqual(requests[0].messages); // nothing from the broken answer was kept

    const api = fakeModel([broken([], new Anthropic.InternalServerError(500, {}, "boom", new Headers())), message([use("tu_v", "submit_verdict", VERDICT)])]);
    await expect(runClaude(c, GENERAL_REVIEW, () => {}, api.turn, signal())).rejects.toThrow(Anthropic.APIError);
    expect(api.requests).toHaveLength(1);
  });

  it(`gives up after ${MAX_TURNS} model calls without a verdict`, async () => {
    const { turn, requests } = fakeModel(Array.from({ length: MAX_TURNS + 1 }, (_, i) => message([use(`tu_${i}`, "get_policy", {})])));
    await expect(runClaude(c, GENERAL_REVIEW, () => {}, turn, signal())).rejects.toThrow(InvestigationError);
    expect(requests).toHaveLength(MAX_TURNS);
  });

  it("offers Claude only the workflow's tools", () => {
    const only = claudeTools({ ...GENERAL_REVIEW, tools: ["get_transaction"] }).map((t) => t.name);
    expect(only).toEqual(["get_transaction", "submit_verdict"]);
  });
});

describe("investigate()", () => {
  const id = flagged[0].id, c = caseFor(id);

  it("demo mode: start, the steps, one verdict, then done; sample data is not saved", async () => {
    const { events, emit } = collect();
    await investigate(c, GENERAL_REVIEW, emit, signal(), { mode: "demo", sleep: noSleep });
    expect(events[0]).toMatchObject({ type: "start", mode: "demo", recipe: { id: GENERAL_REVIEW.id }, tx: { id, sample: true } });
    expect(events[0]).not.toHaveProperty("model");
    const done = events.at(-1);
    expect(done).toMatchObject({ type: "done", saved: false, toolCalls: of(events, "tool_result").length });
    expect(done).not.toHaveProperty("tokens");
    expect(of(events, "verdict")).toHaveLength(1);
    expect(of(events, "error")).toHaveLength(0);
  });

  it("Claude mode: names the model and counts model calls and tokens (cache reads and writes included)", async () => {
    const { turn } = fakeModel([message([use("tu_1", "get_transaction", { transaction_id: id })]), message([use("tu_2", "submit_verdict", VERDICT)])]);
    const { events, emit } = collect();
    await investigate(c, GENERAL_REVIEW, emit, signal(), { mode: "claude", turn });
    expect(events[0]).toMatchObject({ type: "start", mode: "claude", model: "claude-opus-5-5" });
    expect(events.at(-1)).toMatchObject({ type: "done", toolCalls: 1, turns: 2, tokens: { input: 2 * (100 + 50 + 10), output: 40 }, saved: false });
  });

  it("turns a failure into an error event, still followed by done", async () => {
    const { turn } = fakeModel([message([text("")], "refusal")]);
    const { events, emit } = collect();
    await investigate(c, GENERAL_REVIEW, emit, signal(), { mode: "claude", turn });
    expect(of(events, "error")[0].message).toMatch(/declined/);
    expect(events.at(-1)?.type).toBe("done");
  });

  it("goes quiet when stopped: no error and no done", async () => {
    const ac = new AbortController();
    ac.abort();
    const { events, emit } = collect();
    await investigate(c, GENERAL_REVIEW, emit, ac.signal, { mode: "demo" }); // the real pause, which ends at once on abort
    expect(events[0].type).toBe("start");
    expect(of(events, "error")).toHaveLength(0);
    expect(of(events, "done")).toHaveLength(0);
  });
});

describe("live view state", () => {
  const fold = (events: InvestigationEvent[], from: Run = reduceRun(IDLE, { type: "launch", at: 1000 })) =>
    events.reduce<Run>((s, e, i) => reduceRun(s, { type: "event", e, at: 2000 + i }), from);

  it("follows a whole demo run: every tool done, every step done, the verdict in", async () => {
    const { events, emit } = collect();
    await investigate(caseFor(flagged[0].id), GENERAL_REVIEW, emit, signal(), { mode: "demo", sleep: noSleep });
    const s = fold(events);
    expect(s.status).toBe("done");
    expect(s.verdict).toBeDefined();
    expect(s.items.filter((i) => i.kind === "tool").every((i) => i.kind === "tool" && i.state === "done")).toBe(true);
    expect(s.items.some((i) => i.kind === "thought" && (i.open || !i.text.trim()))).toBe(false);
    expect(stepStates(s, GENERAL_REVIEW.steps)).toEqual(GENERAL_REVIEW.steps.map(() => "done"));
  });

  it("shows where a run is: working on a step, the next one, the rest to do", () => {
    const s = fold([
      { type: "start", runId: "r", mode: "claude", recipe: { id: "x", title: "x", description: "", steps: GENERAL_REVIEW.steps, runner: "local" }, tx: { id: "t", label: "", sample: true }, at: "" },
      { type: "tool_call", id: "a", name: "get_transaction", input: {} },
      { type: "tool_result", id: "a", name: "get_transaction", ok: true, summary: "", ms: 1 },
      { type: "tool_pending", id: "b", name: "get_fraud_checks" },
    ]);
    expect(stepStates(s, GENERAL_REVIEW.steps)).toEqual(["done", "working", "to do", "to do", "to do"]);
    const stopped = reduceRun(s, { type: "stopped", at: 9000 });
    expect(stopped.status).toBe("stopped");
    expect(stepStates(stopped, GENERAL_REVIEW.steps)).toEqual(["done", "not reached", "not reached", "not reached", "not reached"]);
    expect(stopped.items.find((i) => i.kind === "tool" && i.id === "b")).toMatchObject({ state: "cancelled" });
  });

  it("drops empty thoughts, marks dropped calls as not run, and ignores a stop after the end", () => {
    const s = fold([
      { type: "thought_start", id: "t1", kind: "thinking" }, { type: "thought_end", id: "t1" },
      { type: "tool_pending", id: "x", name: "get_policy" }, { type: "tool_dropped", id: "x", reason: "Not run." },
      { type: "notice", text: "one" }, { type: "notice", text: "two" },
      { type: "error", message: "boom" }, { type: "done", ms: 1, toolCalls: 0, saved: false },
    ]);
    expect(s.items.map((i) => i.kind)).toEqual(["tool", "notice", "notice"]);
    expect(s.items[0]).toMatchObject({ state: "cancelled", summary: "Not run." });
    expect(new Set(s.items.map((i) => i.id)).size).toBe(3);
    expect(s).toMatchObject({ status: "failed", error: "boom" });
    expect(reduceRun(s, { type: "stopped", at: 1 })).toBe(s);
    expect(reduceRun(s, { type: "closed", at: 1 })).toBe(s);
  });

  it("reports a stream that closes before done as a failure", () => {
    const s = reduceRun(fold([{ type: "tool_call", id: "a", name: "get_policy", input: {} }]), { type: "closed", at: 5000 } as RunAction);
    expect(s).toMatchObject({ status: "failed", endedAt: 5000 });
    expect(s.items[0]).toMatchObject({ state: "cancelled" });
  });

  it("names models plainly", () => {
    expect(modelName("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(modelName("claude-sonnet-4-5-20250929")).toBe("Claude Sonnet 4.5");
    expect(modelName("something-else")).toBe("something-else");
  });
});
