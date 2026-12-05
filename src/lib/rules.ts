// Atlas's built-in brain when no AI key is set: plain, explainable trading rules (no model).
// Keep about $TARGET in each coin: top up whichever is furthest below; take a little profit when a coin is up.
import type { Proposal } from "./agent";

export const TARGET = 300;      // dollars to hold in each of BTC and ETH
export const STEP = 50;         // usual trade size
export const TAKE_PROFIT = 5;   // sell some when a coin is up more than this

type Snap = { cash: number; positions: { symbol: string; value: number; unrealizedPL: number }[] };

export function rulesDecide(s: Snap): Proposal {
  const held = (sym: string) => s.positions.find((p) => p.symbol === sym.replace("/", ""));
  const coins = (["BTC/USD", "ETH/USD"] as const).map((symbol) => ({ symbol, value: held(symbol)?.value ?? 0, pl: held(symbol)?.unrealizedPL ?? 0 }));

  // 1. Top up the coin furthest below target.
  const low = [...coins].sort((a, b) => a.value - b.value)[0];
  const gap = TARGET - low.value;
  if (gap >= 10 && s.cash >= 10) {
    const amt = Math.round(Math.min(gap, STEP, s.cash) * 100) / 100;
    if (amt >= 10) return { action: "buy", symbol: low.symbol, notional: amt, reason: `${low.symbol.slice(0, 3)} is $${gap.toFixed(0)} below its $${TARGET} target, so I'm topping it up by $${amt}.` };
  }
  // 2. Take some profit on a coin that's up.
  const up = [...coins].sort((a, b) => b.pl - a.pl)[0];
  if (up.pl > TAKE_PROFIT && up.value >= 30) {
    const amt = Math.round(Math.min(STEP / 2, up.value - 10) * 100) / 100;
    return { action: "sell", symbol: up.symbol, notional: amt, reason: `${up.symbol.slice(0, 3)} is up $${up.pl.toFixed(2)}, so I'm taking $${amt} of profit.` };
  }
  return { action: "hold", symbol: "BTC/USD", notional: 0, reason: `Both coins are near the $${TARGET} target and nothing is up enough to sell, so I'm holding.` };
}
