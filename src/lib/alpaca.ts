// Alpaca PAPER client. The trading host is a constant: there is no setting that can point this at a live account.
export const PAPER_BASE = "https://paper-api.alpaca.markets";
export const DATA_BASE = "https://data.alpaca.markets";

export const alpacaConfigured = () => Boolean(process.env.ALPACA_API_KEY && process.env.ALPACA_API_SECRET);

function headers(): HeadersInit {
  const key = process.env.ALPACA_API_KEY, secret = process.env.ALPACA_API_SECRET;
  if (!key || !secret) throw new AlpacaError(500, "Alpaca keys are not set");
  return { "APCA-API-KEY-ID": key, "APCA-API-SECRET-KEY": secret, "content-type": "application/json" };
}

export class AlpacaError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function call<T>(base: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(base + path, { ...init, headers: headers(), cache: "no-store" });
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  if (!res.ok) {
    const msg = (body && typeof body === "object" && "message" in body) ? String((body as { message: unknown }).message) : `HTTP ${res.status}`;
    throw new AlpacaError(res.status, msg);
  }
  return body as T;
}

export type Account = { status: string; crypto_status?: string; cash: string; equity: string; last_equity: string; buying_power: string };
export type Position = { symbol: string; qty: string; market_value: string; cost_basis: string; unrealized_pl: string; current_price: string };
export type Order = { id: string; client_order_id: string; symbol: string; side: string; notional: string | null; qty: string | null; filled_qty: string; filled_avg_price: string | null; status: string; submitted_at: string };

export const getAccount = () => call<Account>(PAPER_BASE, "/v2/account");
export const getPositions = () => call<Position[]>(PAPER_BASE, "/v2/positions");
export const getOrder = (id: string) => call<Order>(PAPER_BASE, `/v2/orders/${encodeURIComponent(id)}`);
export const listOrders = (limit = 20) => call<Order[]>(PAPER_BASE, `/v2/orders?status=all&limit=${limit}&direction=desc`);

/** Market order by dollar amount. Crypto accepts only gtc/ioc time in force. */
export const placeNotionalOrder = (o: { symbol: string; side: "buy" | "sell"; notional: number; clientOrderId: string }) =>
  call<Order>(PAPER_BASE, "/v2/orders", {
    method: "POST",
    body: JSON.stringify({ symbol: o.symbol, side: o.side, type: "market", time_in_force: "gtc", notional: o.notional.toFixed(2), client_order_id: o.clientOrderId }),
  });

export type Quote = { bp: number; ap: number; t: string };
export async function getQuotes(symbols: string[]): Promise<Record<string, Quote>> {
  const r = await call<{ quotes: Record<string, Quote> }>(DATA_BASE, `/v1beta3/crypto/us/latest/quotes?symbols=${encodeURIComponent(symbols.join(","))}`);
  return r.quotes ?? {};
}
