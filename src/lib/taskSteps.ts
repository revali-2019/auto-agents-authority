// Steps for the Atlas task workflow (full Node.js; retried on error).
import { attachRun } from "./approvalRun";
import { executeOrder } from "./execute";
import { finishTask, getTask } from "./tasks";

/** Send the agent's proposal through the one order path (guard -> Face ID if big -> Alpaca -> log). Once only. */
export async function placeProposal(taskId: string): Promise<Record<string, unknown>> {
  "use step";
  const t = await getTask(taskId);
  if (!t?.proposal) return { decision: "error", reason: "no proposal" };
  if (t.status === "done") return t.result ?? { decision: "done" };
  const p = t.proposal;
  if (p.action === "hold") {
    const res = { decision: "hold", reason: p.reason };
    await finishTask(taskId, "done", res);
    return res;
  }
  const who = `${p.agent ?? "Atlas"} (on Coder)`;
  const r = await attachRun(await executeOrder({ symbol: p.symbol, side: p.action, notional: p.notional, actor: "agent", agentName: who, reason: p.reason, clientOrderId: `aaa-task-${taskId}` }));
  const res = JSON.parse(JSON.stringify({ ...r.body, httpStatus: r.httpStatus }));
  await finishTask(taskId, "done", res);
  return res;
}

export async function expireTask(taskId: string): Promise<void> {
  "use step";
  const t = await getTask(taskId);
  if (t && t.status !== "done") await finishTask(taskId, "expired", { decision: "expired", reason: "the Coder agent did not answer in 3 minutes" });
}
