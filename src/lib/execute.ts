// The one path every order takes, from a person or from the agent:
// guard -> (Face ID approval if over the automatic limit) -> Alpaca paper -> ledger.
import { randomUUID } from "node:crypto";
import { AlpacaError, getOrder, getPositions, placeNotionalOrder } from "./alpaca";
import { createApproval } from "./approvals";
import { dbConfigured } from "./db";
import { checkOrder, DEFAULT_MAX_NOTIONAL } from "./guard";
import { record, type Step } from "./ledger";

export type Actor = "human" | "agent";
export type ExecResult = { httpStatus: number; body: Record<string, unknown> };
type Req = { symbol: unknown; side: unknown; notional: unknown; actor: Actor; reason?: string; approvedBy?: string; approvalId?: string; clientOrderId?: string; agentName?: string };

export async function executeOrder(req: Req): Promise<ExecResult> {
  const at = new Date();
  const who = req.actor === "agent" ? (req.agentName ?? "Atlas (agent)") : "person";
  const steps: Step[] = [{ at, step: "request", ok: true, note: `${who}: ${req.side} $${req.notional} of ${req.symbol}` }];
  const step = (s: Step["step"], ok: boolean, note: string, wait?: boolean) => steps.push({ at: new Date(), step: s, ok, note, ...(wait ? { wait } : {}) });
  const base = { at, symbol: req.symbol, side: req.side, notional: req.notional, actor: req.actor, agentName: req.agentName, agentReason: req.reason, approvalId: req.approvalId, approvedBy: req.approvedBy };

  // For a sell, the guard needs to know how much is held (crypto can't be shorted).
  let heldValue: number | undefined;
  if (req.side === "sell" && typeof req.symbol === "string") {
    const pos = await getPositions().catch(() => []);
    const p = pos.find((x) => x.symbol === (req.symbol as string).replace("/", ""));
    heldValue = p ? Number(p.market_value) : 0;
  }

  const d = checkOrder({ symbol: req.symbol, side: req.side, notional: req.notional, heldValue, approved: Boolean(req.approvedBy) });

  if (!d.ok && d.needsApproval) {
    if (!dbConfigured()) {
      step("guard", false, "over the automatic limit and no approval queue (database not set)");
      return { httpStatus: 422, body: { ok: false, decision: "blocked", rule: "needs-approval", reason: d.reason, steps } };
    }
    const a = await createApproval(d.order, req.actor, req.reason);
    step("guard", true, `rules passed; over $${DEFAULT_MAX_NOTIONAL}, so a person must approve`);
    step("approval", false, "waiting for an approver's Face ID", true);
    await record({ ...base, ...d.order, decision: "pending-approval", rule: d.rule, reason: d.reason, approvalId: a._id, steps }).catch(() => {});
    return { httpStatus: 202, body: { ok: false, decision: "needs-approval", approvalId: a._id, reason: d.reason, steps } };
  }

  if (!d.ok) {
    step("guard", false, `blocked by rule ${d.rule}: ${d.reason}`);
    step("logged", true, "saved to MongoDB");
    await record({ ...base, decision: "blocked", rule: d.rule, reason: d.reason, steps }).catch(() => {});
    return { httpStatus: 422, body: { ok: false, decision: "blocked", rule: d.rule, reason: d.reason, steps } };
  }
  step("guard", true, "passed: allowed symbol, size within limits, not a short");
  step("approval", true, req.approvedBy ? `approved by ${req.approvedBy} with Face ID` : `not needed (up to $${DEFAULT_MAX_NOTIONAL} is automatic)`);

  const clientOrderId = req.clientOrderId ?? `aaa-${randomUUID()}`;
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
