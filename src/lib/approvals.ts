// Big orders wait here for a Face ID approval (any 1 of the registered approvers).
import { col, newId } from "./webauthn";
import type { CleanOrder } from "./guard";

export const APPROVAL_TTL_MS = 15 * 60_000;
export const REQUIRED_APPROVALS = 1;

export type ApprovalStatus = "pending" | "approving" | "executed" | "failed" | "denied" | "expired";
export type Approval = {
  _id: string; order: CleanOrder; actor: "human" | "agent"; agentReason?: string;
  status: ApprovalStatus; createdAt: Date; expiresAt: Date;
  approvedBy?: string; deniedBy?: string; decidedAt?: Date; result?: Record<string, unknown>;
  runId?: string;          // Vercel Workflow run that waits for the decision
  execClaimed?: boolean;   // set once, so a retried step never places the order twice
};

export async function createApproval(order: CleanOrder, actor: "human" | "agent", agentReason?: string): Promise<Approval> {
  const now = Date.now();
  const a: Approval = { _id: newId(9), order, actor, agentReason, status: "pending", createdAt: new Date(now), expiresAt: new Date(now + APPROVAL_TTL_MS) };
  await (await col<Approval>("approvals")).insertOne(a);
  return a;
}

export async function listApprovals(limit = 10): Promise<Approval[]> {
  const c = await col<Approval>("approvals");
  await c.updateMany({ status: "pending", expiresAt: { $lt: new Date() } }, { $set: { status: "expired" } });
  return c.find({}).sort({ createdAt: -1 }).limit(limit).toArray();
}

export async function getApproval(id: string): Promise<Approval | null> {
  return (await col<Approval>("approvals")).findOne({ _id: id });
}

/** Atomically move pending -> approving so one approval can't execute twice. */
export async function claimApproval(id: string, by: string): Promise<Approval | null> {
  return (await col<Approval>("approvals")).findOneAndUpdate(
    { _id: id, status: "pending", expiresAt: { $gt: new Date() } },
    { $set: { status: "approving", approvedBy: by, decidedAt: new Date() } },
    { returnDocument: "after" },
  );
}

export async function finishApproval(id: string, status: "executed" | "failed", result: Record<string, unknown>) {
  await (await col<Approval>("approvals")).updateOne({ _id: id }, { $set: { status, result } });
}

export async function denyApproval(id: string, by: string): Promise<boolean> {
  const r = await (await col<Approval>("approvals")).updateOne({ _id: id, status: "pending" }, { $set: { status: "denied", deniedBy: by, decidedAt: new Date() } });
  return r.modifiedCount === 1;
}

/** What became of each approval request: id -> status. Unknown ids are left out. */
export async function statusesFor(ids: string[]): Promise<Map<string, ApprovalStatus>> {
  if (!ids.length) return new Map();
  const rows = await (await col<Approval>("approvals")).find({ _id: { $in: ids } }, { projection: { status: 1 } }).toArray();
  return new Map(rows.map((r) => [r._id, r.status]));
}
