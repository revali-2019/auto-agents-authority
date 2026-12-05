// Steps for the approval workflow (full Node.js access; retried on error).
import { col } from "./webauthn";
import { finishApproval, getApproval, type Approval } from "./approvals";
import { executeOrder } from "./execute";

/** Place an approved order once. Only acts if MongoDB says the approval is "approving", which only
 *  the Face ID verify route can set; a forged hook resume therefore does nothing.
 *  Safe to retry: claims the approval for execution first,
 *  and uses a fixed Alpaca client_order_id per approval so the broker rejects a duplicate. */
export async function runApprovedOrder(approvalId: string, approvedBy: string): Promise<Record<string, unknown>> {
  "use step";
  const c = await col<Approval>("approvals");
  const a = await c.findOneAndUpdate(
    { _id: approvalId, status: "approving", execClaimed: { $ne: true } },
    { $set: { execClaimed: true } },
    { returnDocument: "after" },
  );
  if (!a) {
    const now = await getApproval(approvalId);
    return { ok: Boolean(now?.result?.decision === "allowed"), decision: now?.result?.decision ?? "skipped", reason: "already handled", ...(now?.result ?? {}) };
  }
  const r = await executeOrder({ ...a.order, actor: a.actor, reason: a.agentReason, approvedBy: a.approvedBy ?? approvedBy, approvalId, clientOrderId: `aaa-appr-${approvalId}` });
  await finishApproval(approvalId, r.body.ok ? "executed" : "failed", { decision: r.body.decision, rule: r.body.rule, reason: r.body.reason, order: r.body.order });
  return JSON.parse(JSON.stringify(r.body));
}

export async function expireApproval(approvalId: string): Promise<void> {
  "use step";
  await (await col<Approval>("approvals")).updateOne({ _id: approvalId, status: "pending" }, { $set: { status: "expired" } });
}
