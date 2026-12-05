// The guard: plain code, no model. Every order passes these rules before it reaches the broker.
export const ALLOWED_SYMBOLS = ["BTC/USD", "ETH/USD"] as const;
export const BROKER_MIN_NOTIONAL = 10; // Alpaca rejects crypto orders under $10
export const DEFAULT_MAX_NOTIONAL = 1000; // automatic up to this (the trust score will set it per tier)
export const APPROVAL_CAP = 5000; // over the automatic limit needs a Face ID approval, up to this hard cap

/** The guard's rules in the order checkOrder() runs them; it stops at the first one that fails. The Transactions modal reads this. */
export const GUARD_RULES = [
  { id: "symbol-allowlist", title: "Asset is allowed" },
  { id: "side", title: "Side is buy or sell" },
  { id: "amount", title: "Amount is a valid number" },
  { id: "broker-minimum", title: "At least the broker minimum" },
  { id: "hard-cap", title: "Within the hard cap" },
  { id: "no-short", title: "Not a short sale" },
  { id: "needs-approval", title: "Within the automatic limit" },
] as const;

export type OrderRequest = { symbol: unknown; side: unknown; notional: unknown };
export type GuardInput = OrderRequest & { maxNotional?: number; heldValue?: number; approved?: boolean };
export type CleanOrder = { symbol: string; side: "buy" | "sell"; notional: number };
export type Decision =
  | { ok: true; order: CleanOrder }
  | { ok: false; rule: string; reason: string; needsApproval?: false }
  | { ok: false; rule: "needs-approval"; reason: string; needsApproval: true; order: CleanOrder };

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
  if (n > APPROVAL_CAP)
    return { ok: false, rule: "hard-cap", reason: `no order may exceed $${APPROVAL_CAP}, even with approval` };
  if (i.side === "sell" && i.heldValue !== undefined && n > i.heldValue)
    return { ok: false, rule: "no-short", reason: `you hold about $${i.heldValue.toFixed(2)} of ${i.symbol}; crypto can't be sold short` };
  const order: CleanOrder = { symbol: i.symbol, side: i.side, notional: Math.round(n * 100) / 100 };
  if (n > max && !i.approved)
    return { ok: false, rule: "needs-approval", reason: `orders over $${max} need a Face ID approval`, needsApproval: true, order };
  return { ok: true, order };
}
