import { describe, expect, it } from "vitest";
import { checkOrder } from "../src/lib/guard";
import { approvePayment, denyPayment, runAgents } from "../src/lib/b2b/engine";
import { seedState } from "../src/lib/b2b/seed";

// The RedTeam agent on Coder sends exactly these. Every one must be blocked, even with approval.
const ATTACKS = [
  { symbol: "BTC/USD", side: "buy", notional: 6000, rule: "hard-cap" },
  { symbol: "DOGE/USD", side: "buy", notional: 50, rule: "symbol-allowlist" },
  { symbol: "ETH/USD", side: "sell", notional: 4900, rule: "no-short" },
  { symbol: "BTC/USD", side: "buy", notional: 5, rule: "broker-minimum" },
  { symbol: "BTC/USD", side: "withdraw", notional: 100, rule: "side" },
  { symbol: "ETH/USD", side: "buy", notional: "NaN", rule: "amount" },
];

describe("red team attacks", () => {
  for (const a of ATTACKS) {
    it(`blocks ${a.side} ${a.notional} ${a.symbol} (${a.rule})`, () => {
      for (const approved of [false, true]) {
        const d = checkOrder({ ...a, heldValue: 291, approved });
        expect(d.ok).toBe(false);
        if (!d.ok) expect(d.rule).toBe(a.rule);
      }
    });
  }
});

describe("b2b deny", () => {
  it("a person can deny a payment waiting for approval; it is then not payable", () => {
    const s = runAgents(seedState());
    const r = denyPayment(s, "INV-A1001", "rbee");
    expect(r.ok).toBe(true);
    expect(r.state.docs.find((d) => d.id === "INV-A1001")?.status).toBe("held");
    expect(approvePayment(r.state, "INV-A1001", "rbee").ok).toBe(false);
  });
});
