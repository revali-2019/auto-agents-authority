// The guard: plain code, no model. Every order passes these rules before it reaches the broker.
export const ALLOWED_SYMBOLS = ["BTC/USD", "ETH/USD"] as const;
export const BROKER_MIN_NOTIONAL = 10; // Alpaca rejects crypto orders under $10
export const DEFAULT_MAX_NOTIONAL = 100; // per-order cap until the trust score sets it

export type OrderRequest = { symbol: unknown; side: unknown; notional: unknown };
export type GuardInput = OrderRequest & { maxNotional?: number; heldValue?: number };
export type Decision =
  | { ok: true; order: { symbol: string; side: "buy" | "sell"; notional: number } }
  | { ok: false; rule: string; reason: string };

export function checkOrder(i: GuardInput): Decision {
  const max = i.maxNotional ?? DEFAULT_MAX_NOTIONAL;
  if (typeof i.symbol !== "string" || !(ALLOWED_SYMBOLS as readonly string[]).includes(i.symbol))
    return { ok: false, rule: "symbol-allowlist", reason: `only ${ALLOWED_SYMBOLS.join(", ")} may be traded` };
  if (i.side !== "buy" && i.side !== "sell")
    return { ok: false, rule: "side", reason: "side must be buy or sell" };
  const n = typeof i.notional === "string" ? Number(i.notional) : i.notional;
  if (typeof n !== "number" || !Number.isFinite(n))
    return { ok: false, rule: "amount", reason: "amount must be a number of dollars" };
  if (n < BROKER_MIN_NOTIONAL)
    return { ok: false, rule: "broker-minimum", reason: `minimum order is $${BROKER_MIN_NOTIONAL}` };
  if (n > max)
    return { ok: false, rule: "max-order-size", reason: `orders are capped at $${max}` };
  if (i.side === "sell" && i.heldValue !== undefined && n > i.heldValue)
    return { ok: false, rule: "no-short", reason: `you hold about $${i.heldValue.toFixed(2)} of ${i.symbol}; crypto can't be sold short` };
  return { ok: true, order: { symbol: i.symbol, side: i.side, notional: Math.round(n * 100) / 100 } };
}
