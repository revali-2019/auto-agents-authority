import { describe, expect, it } from "vitest";
import { checkOrder } from "../src/lib/guard";

const ok = { symbol: "BTC/USD", side: "buy", notional: 25 };

describe("guard", () => {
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
  it("caps order size at $100 by default and at a given max", () => {
    expect(checkOrder({ ...ok, notional: 100 }).ok).toBe(true);
    const d = checkOrder({ ...ok, notional: 100.01 });
    expect(d.ok || d.rule).toBe("max-order-size");
    expect(checkOrder({ ...ok, notional: 40, maxNotional: 30 }).ok).toBe(false);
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
});
