import { connection } from "next/server";
import { randomUUID } from "node:crypto";
import { AlpacaError, alpacaConfigured, getOrder, getPositions, placeNotionalOrder } from "@/lib/alpaca";
import { checkOrder } from "@/lib/guard";
import { recent, record, type Step } from "@/lib/ledger";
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
  const steps: Step[] = [{ at, step: "request", ok: true, note: `${body?.side} $${body?.notional} of ${body?.symbol}` }];
  const step = (s: Step["step"], ok: boolean, note: string) => steps.push({ at: new Date(), step: s, ok, note });

  // For a sell, the guard needs to know how much is held (crypto can't be shorted).
  let heldValue: number | undefined;
  if (body?.side === "sell" && typeof body?.symbol === "string") {
    const pos = await getPositions().catch(() => []);
    const p = pos.find((x) => x.symbol === body.symbol.replace("/", ""));
    heldValue = p ? Number(p.market_value) : 0;
  }

  const d = checkOrder({ symbol: body?.symbol, side: body?.side, notional: body?.notional, heldValue });
  if (!d.ok) {
    step("guard", false, `blocked by rule ${d.rule}: ${d.reason}`);
    step("logged", true, "saved to MongoDB");
    await record({ at, symbol: body?.symbol, side: body?.side, notional: body?.notional, decision: "blocked", rule: d.rule, reason: d.reason, steps }).catch(() => {});
    return Response.json({ ok: false, decision: "blocked", rule: d.rule, reason: d.reason, steps }, { status: 422 });
  }
  step("guard", true, "passed: allowed symbol, size within limits, not a short");

  const clientOrderId = `aaa-${randomUUID()}`;
  try {
    let o = await placeNotionalOrder({ ...d.order, clientOrderId });
    step("broker", true, `sent to Alpaca paper (order ${o.id.slice(0, 8)})`);
    // Crypto market orders fill in milliseconds; one short re-read usually shows "filled".
    await new Promise((r) => setTimeout(r, 400));
    o = await getOrder(o.id).catch(() => o);
    const filledQty = Number(o.filled_qty), avgPrice = o.filled_avg_price ? Number(o.filled_avg_price) : null;
    step("fill", o.status === "filled", o.status === "filled" ? `filled ${filledQty} at $${avgPrice}` : `status ${o.status}`);
    step("logged", true, "saved to MongoDB");
    await record({ at, ...d.order, decision: "allowed", clientOrderId, alpacaOrderId: o.id, status: o.status, filledQty, avgPrice, steps }).catch(() => {});
    return Response.json({
      ok: true, decision: "allowed", steps,
      order: { id: o.id, symbol: o.symbol, side: o.side, notional: d.order.notional, status: o.status, filledQty, avgPrice },
    });
  } catch (e) {
    const reason = (e as Error).message;
    step("broker", false, `Alpaca refused: ${reason}`);
    step("logged", true, "saved to MongoDB");
    await record({ at, ...d.order, decision: "broker-rejected", clientOrderId, reason, steps }).catch(() => {});
    return Response.json({ ok: false, decision: "broker-rejected", reason, steps }, { status: e instanceof AlpacaError ? 502 : 500 });
  }
}
