// Trade tasks for Atlas, the trading agent that runs in a Coder workspace.
// The app creates a task; a Vercel Workflow run waits for the agent's proposal; the agent
// picks the task up (PIN) and answers (PIN); the proposal then goes through the guard.
import { z } from "zod";
import { col, newId } from "./webauthn";

export const TASK_TTL_MS = 3 * 60_000;
export type TaskStatus = "open" | "claimed" | "answered" | "done" | "expired";
export type Ask = { symbol?: "BTC/USD" | "ETH/USD"; side?: "buy" | "sell"; notional?: number; note?: string };
export type Task = {
  _id: string; agent: "atlas"; ask: Ask; status: TaskStatus; createdAt: Date; expiresAt: Date;
  runId?: string; claimedAt?: Date; claimedBy?: string;
  proposal?: Proposal; result?: Record<string, unknown>; doneAt?: Date;
};

export const ProposalSchema = z.object({
  action: z.enum(["buy", "sell", "hold"]),
  symbol: z.enum(["BTC/USD", "ETH/USD"]),
  notional: z.number().finite().nonnegative(),
  reason: z.string().min(1).max(500),
  agent: z.string().max(60).optional(),
});
export type Proposal = z.infer<typeof ProposalSchema>;

export const AskSchema = z.object({
  symbol: z.enum(["BTC/USD", "ETH/USD"]).optional(),
  side: z.enum(["buy", "sell"]).optional(),
  notional: z.number().finite().positive().max(1_000_000).optional(),
  note: z.string().max(200).optional(),
});

const tasks = () => col<Task>("agent_tasks");

export async function createTask(ask: Ask): Promise<Task> {
  const now = Date.now();
  const t: Task = { _id: newId(9), agent: "atlas", ask, status: "open", createdAt: new Date(now), expiresAt: new Date(now + TASK_TTL_MS) };
  await (await tasks()).insertOne(t);
  return t;
}
export async function setTaskRun(id: string, runId: string) { await (await tasks()).updateOne({ _id: id }, { $set: { runId } }); }

/** Oldest open task, claimed atomically so two agents never take the same one. */
export async function claimNext(by: string): Promise<Task | null> {
  return (await tasks()).findOneAndUpdate(
    { status: "open", expiresAt: { $gt: new Date() } },
    { $set: { status: "claimed", claimedAt: new Date(), claimedBy: by } },
    { sort: { createdAt: 1 }, returnDocument: "after" },
  );
}
/** Only the claimed task can be answered, and only once. */
export async function answerTask(id: string, p: Proposal): Promise<Task | null> {
  return (await tasks()).findOneAndUpdate({ _id: id, status: "claimed" }, { $set: { status: "answered", proposal: p } }, { returnDocument: "after" });
}
export async function getTask(id: string) { return (await tasks()).findOne({ _id: id }); }
export async function listTasks(limit = 10) {
  const c = await tasks();
  await c.updateMany({ status: { $in: ["open", "claimed"] }, expiresAt: { $lt: new Date() } }, { $set: { status: "expired" } });
  return c.find({}).sort({ createdAt: -1 }).limit(limit).toArray();
}
export async function finishTask(id: string, status: "done" | "expired", result: Record<string, unknown>) {
  await (await tasks()).updateOne({ _id: id }, { $set: { status, result, doneAt: new Date() } });
}
