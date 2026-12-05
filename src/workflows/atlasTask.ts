// Vercel Workflow: one trade task for Atlas, the trading agent running in a Coder workspace.
// 1. wait (paused, no compute) until the agent answers or 3 minutes pass
// 2. its proposal goes through the guard; over $1,000 starts the Face ID approval workflow
import { createHook, sleep } from "workflow";
import { expireTask, placeProposal } from "@/lib/taskSteps";

export const taskToken = (taskId: string) => `task:${taskId}`;

export async function atlasTaskWorkflow(taskId: string) {
  "use workflow";
  const hook = createHook<{ answered: true }>({ token: taskToken(taskId) });
  const first = await Promise.race([hook, sleep("3m").then(() => "timeout" as const)]);
  if (first === "timeout") {
    await expireTask(taskId);
    return { taskId, outcome: "expired" };
  }
  const result = await placeProposal(taskId);
  return { taskId, outcome: String(result.decision ?? "error"), result };
}
