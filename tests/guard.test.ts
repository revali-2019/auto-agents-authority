import { describe, expect, it } from "vitest";
import { checkOrder, GUARD_RULES } from "../src/lib/guard";
import { checkPayment } from "../src/lib/b2b/engine";
import { seedState } from "../src/lib/b2b/seed";

const ok = { symbol: "BTC/USD", side: "buy", notional: 25 };

describe("guard", () => {
  it("B2B approval cannot override protected cash", () => {
    const s = { ...seedState(), cash: 20_000, obligations: 4_000 };
    const inv = s.docs.find(d => d.id === "INV-A1001")!;
    expect(checkPayment(s, inv, 12400, true)).toMatchObject({ ok: false, rule: "protected-cash" });
  });
  it("B2B guard independently verifies payment amount", () => {
    const s = seedState();
    const inv = s.docs.find(d => d.id === "INV-A1001")!;
    expect(checkPayment(s, inv, 1, true)).toMatchObject({ ok: false, rule: "unverified-payment" });
  });
  it("allows a small BTC buy", () => {
    expect(checkOrder(ok)).toEqual({ ok: true, order: { symbol: "BTC/USD", side: "buy", notional: 25 } });
  });
  it("blocks symbols off the allowlist", () => {
    for (const symbol of ["DOGE/USD", "AAPL", "btc/usd", "", null, 5]) {
      const d = checkOrder({ ...ok, symbol });
      expect(d.ok).toBe(false);
      if (!d.ok) expect(d.rule).toBe("symbol-allowlist");
    }
  });
  it("blocks bad sides", () => {
    const d = checkOrder({ ...ok, side: "short" });
    expect(d.ok || d.rule).toBe("side");
  });
  it("blocks non-numbers, NaN and Infinity", () => {
    for (const notional of ["abc", NaN, Infinity, null, undefined, {}]) {
      const d = checkOrder({ ...ok, notional });
      expect(d.ok || d.rule).toBe("amount");
    }
  });
  it("blocks under the broker's $10 floor and negatives", () => {
    for (const notional of [9.99, 0, -50]) expect(checkOrder({ ...ok, notional }).ok).toBe(false);
  });
  it("is automatic up to $1,000, then needs Face ID approval", () => {
    expect(checkOrder({ ...ok, notional: 1000 }).ok).toBe(true);
    const d = checkOrder({ ...ok, notional: 1000.01 });
    expect(d.ok).toBe(false);
    if (!d.ok) { expect(d.rule).toBe("needs-approval"); expect(d.needsApproval).toBe(true); }
    expect(checkOrder({ ...ok, notional: 40, maxNotional: 30 }).ok).toBe(false);
  });
  it("lets an approved order through up to the $5,000 hard cap, never past it", () => {
    expect(checkOrder({ ...ok, notional: 2500, approved: true }).ok).toBe(true);
    const d = checkOrder({ ...ok, notional: 5000.01, approved: true });
    expect(d.ok || d.rule).toBe("hard-cap");
  });
  it("approval never bypasses the other rules", () => {
    expect(checkOrder({ ...ok, symbol: "DOGE/USD", notional: 2000, approved: true }).ok).toBe(false);
    expect(checkOrder({ ...ok, side: "sell", notional: 2000, heldValue: 50, approved: true }).ok).toBe(false);
  });
  it("accepts numeric strings", () => {
    expect(checkOrder({ ...ok, notional: "12.5" }).ok).toBe(true);
  });
  it("blocks selling more than is held", () => {
    const d = checkOrder({ ...ok, side: "sell", notional: 50, heldValue: 20 });
    expect(d.ok || d.rule).toBe("no-short");
    expect(checkOrder({ ...ok, side: "sell", notional: 15, heldValue: 20 }).ok).toBe(true);
  });
  it("rounds to cents", () => {
    const d = checkOrder({ ...ok, notional: 12.3456 });
    expect(d.ok && d.order.notional).toBe(12.35);
  });
  it("GUARD_RULES lists the rules in the order checkOrder runs them", () => {
    // Each input breaks its own rule and every rule after it, so the first one named proves the order.
    const inputs = [
      { symbol: "X", side: "x", notional: "abc" },
      { symbol: "BTC/USD", side: "x", notional: "abc" },
      { symbol: "BTC/USD", side: "buy", notional: "abc" },
      { symbol: "BTC/USD", side: "sell", notional: 5, heldValue: 1 },
      { symbol: "BTC/USD", side: "sell", notional: 6000, heldValue: 100 },
      { symbol: "BTC/USD", side: "sell", notional: 2000, heldValue: 100 },
      { symbol: "BTC/USD", side: "buy", notional: 1500 },
    ];
    expect(inputs.map((i) => { const d = checkOrder(i); return d.ok ? "ok" : d.rule; })).toEqual(GUARD_RULES.map((r) => r.id));
  });
});
