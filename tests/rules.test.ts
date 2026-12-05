import { describe, expect, it } from "vitest";
import { rulesDecide, TARGET } from "../src/lib/rules";

const pos = (btc: number, eth: number, btcPL = 0, ethPL = 0) => [
  { symbol: "BTCUSD", value: btc, unrealizedPL: btcPL }, { symbol: "ETHUSD", value: eth, unrealizedPL: ethPL },
];

describe("Atlas rules", () => {
  it("tops up the coin furthest below target, $50 at a time", () => {
    const p = rulesDecide({ cash: 10_000, positions: pos(330, 50) });
    expect(p).toMatchObject({ action: "buy", symbol: "ETH/USD", notional: 50 });
  });
  it("buys only the remaining gap when close to target", () => {
    const p = rulesDecide({ cash: 10_000, positions: pos(TARGET - 20, TARGET + 5) });
    expect(p).toMatchObject({ action: "buy", symbol: "BTC/USD", notional: 20 });
  });
  it("takes profit when at target and a coin is up", () => {
    const p = rulesDecide({ cash: 10_000, positions: pos(TARGET + 10, TARGET, 9, 1) });
    expect(p).toMatchObject({ action: "sell", symbol: "BTC/USD", notional: 25 });
  });
  it("holds when nothing to do", () => {
    expect(rulesDecide({ cash: 10_000, positions: pos(TARGET, TARGET, 1, 1) }).action).toBe("hold");
  });
  it("never proposes a buy without cash, and every order is within guard limits", () => {
    expect(rulesDecide({ cash: 5, positions: pos(0, 0) }).action).toBe("hold");
    for (const [b, e] of [[0, 0], [100, 900], [5000, 0]]) {
      const p = rulesDecide({ cash: 10_000, positions: pos(b, e, 50, 50) });
      if (p.action !== "hold") { expect(p.notional).toBeGreaterThanOrEqual(10); expect(p.notional).toBeLessThanOrEqual(1000); }
    }
  });
});
