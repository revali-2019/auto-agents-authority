// Start / resume / read the approval workflow from API routes.
import { getRun, resumeHook, start } from "workflow/api";
import { approvalToken, approvalWorkflow, type ApprovalOutcome, type ApprovalSignal } from "@/workflows/approval";
import { col } from "./webauthn";
import type { Approval } from "./approvals";
import type { ExecResult } from "./execute";

/** After executeOrder queued an approval (202), start its workflow run and remember the run id. */
export async function attachRun(r: ExecResult): Promise<ExecResult> {
  const id = r.body.approvalId;
  if (r.body.decision !== "needs-approval" || typeof id !== "string") return r;
  try {
    const run = await start(approvalWorkflow, [id], { hook: { token: approvalToken(id) } });
    await (await col<Approval>("approvals")).updateOne({ _id: id }, { $set: { runId: run.runId } });
    return { ...r, body: { ...r.body, runId: run.runId } };
  } catch (e) {
    console.error("approval workflow did not start; approval falls back to direct execution", (e as Error).message);
    return r;
  }
}

/** Resume a paused run. Callers must have checked who is deciding (Face ID) first. */
export async function signal(approvalId: string, s: ApprovalSignal): Promise<boolean> {
  try { await resumeHook(approvalToken(approvalId), s); return true; } catch { return false; }
}

/** Wait (up to ms) for the run's result. */
export async function outcome(runId: string, ms = 20_000): Promise<ApprovalOutcome | null> {
  const run = getRun<ApprovalOutcome>(runId);
  return Promise.race([run.returnValue as Promise<ApprovalOutcome>, new Promise<null>((r) => setTimeout(() => r(null), ms))]).catch(() => null);
}

export async function runStatus(runId: string): Promise<string | null> {
  try { return await getRun(runId).status; } catch { return null; }
}
