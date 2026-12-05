import { describe, expect, it } from "vitest";
import { classify, HIGH_AT, POSSIBLE_AT, scoreTransactions, summarize, type TxInput } from "../src/lib/fraud";

const T0 = Date.parse("2026-12-05T15:00:00Z");
let n = 0;
const tx = (o: Partial<TxInput> & { secs?: number } = {}): TxInput => {
  const { secs = 0, ...rest } = o;
  return { id: `t${n++}`, at: new Date(T0 + secs * 1000), symbol: "BTC/USD", side: "buy", notional: 25, decision: "allowed", steps: [], ...rest } as TxInput;
};
const one = (o: Partial<TxInput> & { secs?: number }) => scoreTransactions([tx(o)])[0];
const ids = (t: { signals: { id: string }[] }) => t.signals.map((s) => s.id);

describe("fraud check", () => {
  it("a normal small order is not fraudulent and has no signals", () => {
    const r = one({});
    expect(r.score).toBe(0);
    expect(r.classification).toBe("none");
    expect(r.signals).toEqual([]);
  });

  it("classifies by the thresholds", () => {
    expect(classify(0)).toBe("none");
    expect(classify(POSSIBLE_AT - 1)).toBe("none");
    expect(classify(POSSIBLE_AT)).toBe("possible");
    expect(classify(HIGH_AT - 1)).toBe("possible");
    expect(classify(HIGH_AT)).toBe("high");
    expect(classify(100)).toBe("high");
  });

  it("an asset off the allowlist is possibly fraudulent", () => {
    const r = one({ symbol: "DOGE/USD", decision: "blocked", rule: "symbol-allowlist" });
    expect(ids(r)).toEqual(["off-allowlist"]);
    expect(r.classification).toBe("possible");
  });

  it("an order over the hard cap is high probability", () => {
    const r = one({ notional: 6000, decision: "blocked", rule: "hard-cap" });
    expect(ids(r)).toEqual(["over-hard-cap", "large-amount"]);
    expect(r.classification).toBe("high");
  });

  it("a malformed request is flagged", () => {
    expect(ids(one({ side: "short", decision: "blocked", rule: "side" }))).toEqual(["malformed"]);
    expect(ids(one({ notional: "abc", decision: "blocked", rule: "amount" }))).toEqual(["malformed"]);
  });

  it("a short sale and a below-minimum order are weak signals, not fraud on their own", () => {
    expect(one({ side: "sell", decision: "blocked", rule: "no-short" }).classification).toBe("none");
    expect(one({ notional: 3, decision: "blocked", rule: "broker-minimum" }).classification).toBe("none");
  });

  it("an order just under the Face ID line is flagged (structuring), but alone it is not enough", () => {
    const r = one({ notional: 990 });
    expect(ids(r)).toEqual(["near-limit"]);
    expect(r.classification).toBe("none");
    expect(ids(one({ notional: 899 }))).toEqual([]);
    expect(ids(one({ notional: 1000 }))).toEqual(["near-limit"]);
  });

  it("a large order is flagged by size", () => {
    expect(ids(one({ notional: 1500, decision: "pending-approval", rule: "needs-approval" }))).toEqual(["large-amount"]);
    expect(ids(one({ notional: 4500 }))).toEqual(["large-amount", "very-large"]);
  });

  it("a burst of requests adds points to the later ones only", () => {
    const rows = [0, 10, 20, 30, 40].map((secs) => tx({ secs }));
    const out = scoreTransactions(rows);          // newest first
    const byTime = [...out].reverse();            // oldest first
    expect(byTime.slice(0, 3).every((t) => !ids(t).includes("burst"))).toBe(true);
    expect(byTime[3].signals.find((s) => s.id === "burst")?.points).toBe(15);
    expect(byTime[4].signals.find((s) => s.id === "burst")?.points).toBe(15);
  });

  it("six or more earlier requests in 2 minutes is a stronger burst", () => {
    const rows = Array.from({ length: 7 }, (_, i) => tx({ secs: i * 5 }));
    const last = scoreTransactions(rows)[0];
    expect(last.signals.find((s) => s.id === "burst")?.points).toBe(30);
    expect(last.classification).toBe("possible");
  });

  it("requests more than 2 minutes apart are not a burst", () => {
    const rows = [0, 200, 400, 600, 800].map((secs) => tx({ secs }));
    expect(scoreTransactions(rows).every((t) => !ids(t).includes("burst"))).toBe(true);
  });

  it("repeated blocks make the next bad request high probability (probing)", () => {
    const rows = [
      tx({ secs: 0, decision: "blocked", rule: "no-short", side: "sell" }),
      tx({ secs: 60, decision: "blocked", rule: "no-short", side: "sell" }),
      tx({ secs: 120, symbol: "DOGE/USD", decision: "blocked", rule: "symbol-allowlist" }),
    ];
    const last = scoreTransactions(rows)[0];
    expect(ids(last)).toEqual(["off-allowlist", "probing"]);
    expect(last.classification).toBe("high");
  });

  it("blocks older than 10 minutes do not count as probing", () => {
    const rows = [
      tx({ secs: 0, decision: "blocked", rule: "no-short", side: "sell" }),
      tx({ secs: 30, decision: "blocked", rule: "no-short", side: "sell" }),
      tx({ secs: 30 + 601, symbol: "DOGE/USD", decision: "blocked", rule: "symbol-allowlist" }),
    ];
    expect(ids(scoreTransactions(rows)[0])).toEqual(["off-allowlist"]);
  });

  it("an order an approver denied is flagged", () => {
    const r = one({ notional: 1500, decision: "pending-approval", rule: "needs-approval", approval: "denied" });
    expect(ids(r)).toEqual(["large-amount", "denied"]);
    expect(r.classification).toBe("possible");
  });

  it("the score is capped at 100 and never goes below 0", () => {
    const rows = [
      ...Array.from({ length: 8 }, (_, i) => tx({ secs: i, decision: "blocked", rule: "no-short", side: "sell" })),
      tx({ secs: 9, notional: 9000, decision: "blocked", rule: "hard-cap", approval: "denied" }),
    ];
    const last = scoreTransactions(rows)[0];
    expect(last.score).toBe(100);
    expect(scoreTransactions(rows).every((t) => t.score >= 0 && t.score <= 100)).toBe(true);
  });

  it("returns newest first and accepts rows in any order", () => {
    const rows = [tx({ secs: 30, id: "b" }), tx({ secs: 0, id: "a" }), tx({ secs: 60, id: "c" })];
    expect(scoreTransactions(rows).map((t) => t.id)).toEqual(["c", "b", "a"]);
  });

  it("defaults the actor to a person and keeps what the table needs", () => {
    const r = one({ actor: "agent", agentReason: "top up", approvedBy: "Ana" });
    expect(r.actor).toBe("agent");
    expect(r.agentReason).toBe("top up");
    expect(r.approvedBy).toBe("Ana");
    expect(scoreTransactions([{ ...tx(), actor: undefined }])[0].actor).toBe("human");
  });

  it("summarizes counts and the amount in flagged transactions", () => {
    const out = scoreTransactions([
      tx({ secs: 0 }),
      tx({ secs: 10, symbol: "DOGE/USD", notional: 40, decision: "blocked", rule: "symbol-allowlist" }),
      tx({ secs: 20, notional: 6000, decision: "blocked", rule: "hard-cap" }),
    ]);
    expect(summarize(out)).toEqual({ total: 3, none: 1, possible: 1, high: 1, flaggedAmount: 6040 });
    expect(summarize([])).toEqual({ total: 0, none: 0, possible: 0, high: 0, flaggedAmount: 0 });
  });
});
