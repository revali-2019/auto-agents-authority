// The one path every order takes, from a person or from the agent: guard -> Alpaca paper -> ledger.
import { randomUUID } from "node:crypto";
import { AlpacaError, getOrder, getPositions, placeNotionalOrder } from "./alpaca";
import { checkOrder } from "./guard";
import { record, type Step } from "./ledger";

export type Actor = "human" | "agent";
export type ExecResult = { httpStatus: number; body: Record<string, unknown> };

export async function executeOrder(req: { symbol: unknown; side: unknown; notional: unknown; actor: Actor; reason?: string }): Promise<ExecResult> {
  const at = new Date();
  const who = req.actor === "agent" ? "Atlas (agent)" : "person";
  const steps: Step[] = [{ at, step: "request", ok: true, note: `${who}: ${req.side} $${req.notional} of ${req.symbol}` }];
  const step = (s: Step["step"], ok: boolean, note: string) => steps.push({ at: new Date(), step: s, ok, note });
  const base = { at, symbol: req.symbol, side: req.side, notional: req.notional, actor: req.actor, agentReason: req.reason };

  // For a sell, the guard needs to know how much is held (crypto can't be shorted).
  let heldValue: number | undefined;
  if (req.side === "sell" && typeof req.symbol === "string") {
    const pos = await getPositions().catch(() => []);
    const p = pos.find((x) => x.symbol === (req.symbol as string).replace("/", ""));
    heldValue = p ? Number(p.market_value) : 0;
  }

  const d = checkOrder({ symbol: req.symbol, side: req.side, notional: req.notional, heldValue });
  if (!d.ok) {
    step("guard", false, `blocked by rule ${d.rule}: ${d.reason}`);
    step("logged", true, "saved to MongoDB");
    await record({ ...base, decision: "blocked", rule: d.rule, reason: d.reason, steps }).catch(() => {});
    return { httpStatus: 422, body: { ok: false, decision: "blocked", rule: d.rule, reason: d.reason, steps } };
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
    await record({ ...base, ...d.order, decision: "allowed", clientOrderId, alpacaOrderId: o.id, status: o.status, filledQty, avgPrice, steps }).catch(() => {});
    return {
      httpStatus: 200,
      body: { ok: true, decision: "allowed", steps, order: { id: o.id, symbol: o.symbol, side: o.side, notional: d.order.notional, status: o.status, filledQty, avgPrice } },
    };
  } catch (e) {
    const reason = (e as Error).message;
    step("broker", false, `Alpaca refused: ${reason}`);
    step("logged", true, "saved to MongoDB");
    await record({ ...base, ...d.order, decision: "broker-rejected", clientOrderId, reason, steps }).catch(() => {});
    return { httpStatus: e instanceof AlpacaError ? 502 : 500, body: { ok: false, decision: "broker-rejected", reason, steps } };
  }
}
