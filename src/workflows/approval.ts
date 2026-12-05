// Vercel Workflow SDK: an order over the automatic limit becomes a durable run that PAUSES
// until a human decides (Face ID approve, deny) or 15 minutes pass. The run itself then places
// the order, through the guard again. Face ID is checked in the verify route BEFORE the run is
// resumed; nothing public can resume a run.
import { createHook, sleep } from "workflow";
import { expireApproval, runApprovedOrder } from "@/lib/approvalSteps";

export type ApprovalSignal = { decision: "approved"; approvedBy: string } | { decision: "denied"; by: string };
export type ApprovalOutcome = { approvalId: string; outcome: string; body?: Record<string, unknown>; by?: string };

export const approvalToken = (approvalId: string) => `approval:${approvalId}`;

export async function approvalWorkflow(approvalId: string): Promise<ApprovalOutcome> {
  "use workflow";
  const hook = createHook<ApprovalSignal>({ token: approvalToken(approvalId) });
  const first = await Promise.race([hook, sleep("15m").then(() => "timeout" as const)]);
  if (first === "timeout") {
    await expireApproval(approvalId);
    return { approvalId, outcome: "expired" };
  }
  if (first.decision === "denied") return { approvalId, outcome: "denied", by: first.by };
  const body = await runApprovedOrder(approvalId, first.approvedBy);
  return { approvalId, outcome: String(body.decision ?? "error"), body, by: first.approvedBy };
}
