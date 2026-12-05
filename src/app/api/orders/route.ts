import { connection } from "next/server";
import { randomUUID } from "node:crypto";
import { AlpacaError, alpacaConfigured, getOrder, getPositions, placeNotionalOrder } from "@/lib/alpaca";
import { checkOrder } from "@/lib/guard";
import { recent, record } from "@/lib/ledger";
import { pinOk } from "@/lib/pin";
import { safeError } from "@/lib/db";

// GET /api/orders -> the last 20 order requests and decisions (from MongoDB)
export async function GET() {
  await connection();
  try {
    return Response.json({ ok: true, orders: await recent(20) });
  } catch (e) {
    return Response.json({ ok: false, reason: safeError(e) }, { status: 503 });
  }
}

// POST /api/orders { symbol, side, notional } with header x-trade-pin
// -> guard -> Alpaca paper market order -> ledger
export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  if (!alpacaConfigured()) return Response.json({ ok: false, reason: "Alpaca keys are not set" }, { status: 503 });
  const body = await req.json().catch(() => ({}));
  const at = new Date();

  // For a sell, the guard needs to know how much is held (crypto can't be shorted).
  let heldValue: number | undefined;
  if (body?.side === "sell" && typeof body?.symbol === "string") {
    const pos = await getPositions().catch(() => []);
    const p = pos.find((x) => x.symbol === body.symbol.replace("/", ""));
    heldValue = p ? Number(p.market_value) : 0;
  }

  const d = checkOrder({ symbol: body?.symbol, side: body?.side, notional: body?.notional, heldValue });
  if (!d.ok) {
    await record({ at, symbol: body?.symbol, side: body?.side, notional: body?.notional, decision: "blocked", rule: d.rule, reason: d.reason }).catch(() => {});
    return Response.json({ ok: false, decision: "blocked", rule: d.rule, reason: d.reason }, { status: 422 });
  }

  const clientOrderId = `aaa-${randomUUID()}`;
  try {
    let o = await placeNotionalOrder({ ...d.order, clientOrderId });
    // Crypto market orders fill in milliseconds; one short re-read usually shows "filled".
    await new Promise((r) => setTimeout(r, 400));
    o = await getOrder(o.id).catch(() => o);
    await record({ at, ...d.order, decision: "allowed", clientOrderId, alpacaOrderId: o.id, status: o.status }).catch(() => {});
    return Response.json({
      ok: true, decision: "allowed",
      order: { id: o.id, symbol: o.symbol, side: o.side, notional: d.order.notional, status: o.status, filledQty: Number(o.filled_qty), avgPrice: o.filled_avg_price ? Number(o.filled_avg_price) : null },
    });
  } catch (e) {
    const reason = (e as Error).message;
    await record({ at, ...d.order, decision: "broker-rejected", clientOrderId, reason }).catch(() => {});
    return Response.json({ ok: false, decision: "broker-rejected", reason }, { status: e instanceof AlpacaError ? 502 : 500 });
  }
}
