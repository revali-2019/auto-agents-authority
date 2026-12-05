import { describe, expect, it } from "vitest";
import { factSheet, policyGate, runInvestigation } from "../agents/fraud/investigate.mjs";
import { parseFraudCase } from "../src/lib/fraudCase";

const at = (min: number) => new Date(Date.parse("2026-12-05T18:00:00Z") - min * 60 * 1000).toISOString();

function orders(n: number, notional = 50) {
  return Array.from({ length: n }, (_, i) => ({
    at: at(30 + i * 60), actor: "human", side: "buy", symbol: "BTC/USD", notional, decision: "allowed",
  }));
}

const drainCase = {
  caseId: "case_drain",
  flaggedBy: "teammate-rule",
  flagReason: "sell looks large",
  transaction: { at: "2026-12-05T18:00:00Z", actor: "human", symbol: "BTC/USD", side: "sell" as const, notional: 5000 },
  account: { cash: 1000, equity: 7000, positions: [{ symbol: "BTC/USD", value: 5500 }] },
  history: orders(6, 40),
};

describe("fact sheet", () => {
  it("labels a sell of most of the position and a quiet recent hour", () => {
    const f = factSheet(drainCase);
    expect(f.drain).toBe("most");
    expect(f.historyCount).toBe(6);
    expect(f.size).toBe("extreme");
    expect(f.velocity).toBe("quiet");
    expect(f.missing).toEqual([]);
  });

  it("labels a burst when three orders fall in the hour before this one", () => {
    const f = factSheet({
      ...drainCase,
      transaction: { ...drainCase.transaction, side: "buy", notional: 40 },
      history: [10, 20, 30].map((m) => ({ at: at(m), actor: "human", side: "buy", symbol: "BTC/USD", notional: 40, decision: "allowed" })),
    });
    expect(f.velocity).toBe("burst");
    expect(f.ordersLast60Min).toBe(3);
  });

  it("lists missing history instead of treating an empty record as a pass", () => {
    const f = factSheet({ caseId: "case_new", transaction: { at: "2026-12-05T18:00:00Z", symbol: "ETH/USD", side: "buy", notional: 25 } });
    expect(f.missing).toContain("history");
    expect(f.missing).toContain("account");
    expect(f.size).toBe("unknown");
    expect(f.historyCount).toBe(0);
  });
});

describe("policy gate", () => {
  it("turns a false positive into fraud when the sell is most of the position", () => {
    const facts = factSheet(drainCase);
    const gated = policyGate({ decision: "false_positive", friction: "ask_customer" }, facts);
    expect(gated.decision).toBe("fraud");
    expect(gated.friction).toBe("hold");
    expect(gated.notes.some((n) => n.includes("most-of-position"))).toBe(true);
  });

  it("keeps a thin history from being cleared", () => {
    const facts = factSheet({ ...drainCase, history: orders(2, 40), transaction: { ...drainCase.transaction, side: "buy", notional: 40 } });
    const gated = policyGate({ decision: "false_positive", friction: "ask_customer" }, facts);
    expect(gated.decision).toBe("inconclusive");
    expect(gated.friction).toBe("hold");
  });

  it("leaves a fraud proposal in place", () => {
    const gated = policyGate({ decision: "fraud", friction: "ask_customer" }, factSheet(drainCase));
    expect(gated.decision).toBe("fraud");
    expect(gated.friction).toBe("hold");
  });
});

describe("investigation loop", () => {
  it("runs the three tools in process, then lets the gate tighten the proposal", async () => {
    let step = 0;
    const result = await runInvestigation(drainCase, {
      model: "test-model",
      readPriors: () => [{ caseId: "old", decision: "fraud", pattern: "position_drain", reasoning: "earlier drain" }],
      priorsDir: "/tmp",
      complete: async ({ tools }: { tools?: unknown[] }) => {
        step += 1;
        if (tools && step === 1) {
          return { content: [
            { type: "tool_use", id: "t1", name: "get_fact_sheet", input: {} },
            { type: "tool_use", id: "t2", name: "get_history", input: {} },
            { type: "tool_use", id: "t3", name: "get_prior_investigations", input: { symbol: "BTC/USD" } },
          ] };
        }
        if (tools) return { content: [{ type: "text", text: "Recent buys were about $40. This sell is most of the position." }] };
        if (step === 3) return { content: [{ type: "text", text: JSON.stringify({ pattern: "position_drain", note: "drain is most" }) }] };
        if (step === 4) return { content: [{ type: "text", text: JSON.stringify({ decision: "false_positive", friction: "ask_customer", reasoning: "The model thought it was fine." }) }] };
        return { content: [{ type: "text", text: "Draft: the gate changed a false positive to fraud because the sell is most of the position." }] };
      },
    });
    expect(result.toolCalls.map((t) => t.name)).toEqual(["get_fact_sheet", "get_history", "get_prior_investigations"]);
    expect(result.toolCalls[2].result).toEqual([{ caseId: "old", decision: "fraud", pattern: "position_drain", reasoning: "earlier drain" }]);
    expect(result.proposal.decision).toBe("false_positive");
    expect(result.decision).toBe("fraud");
    expect(result.friction).toBe("hold");
    expect(result.pattern).toBe("position_drain");
    expect(result.trace).toHaveLength(3);
  });
});

describe("case packet", () => {
  it("accepts a flagged case and rejects a bad id", () => {
    expect(parseFraudCase(drainCase).ok).toBe(true);
    const bad = parseFraudCase({ ...drainCase, caseId: "../etc" });
    expect(bad.ok).toBe(false);
  });
});
