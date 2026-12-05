// Every time Atlas is asked, what it proposed and what happened, in MongoDB (collection "agent_runs").
import { dbConfigured, getDb } from "./db";

export type AgentRunDoc = {
  at: Date;
  ok: boolean;                       // false = the agent itself failed (API error)
  brain?: "rules" | "claude";
  action?: "buy" | "sell" | "hold"; symbol?: string; notional?: number; reason?: string;
  outcome: "held" | "allowed" | "blocked" | "needs-approval" | "broker-rejected" | "error";
  rule?: string; detail?: string; approvalId?: string; avgPrice?: number | null;
  snapshot?: { cash: number; equity: number; positions: { symbol: string; value: number }[] };
  ms: number;
};

export async function logRun(r: AgentRunDoc) {
  if (!dbConfigured()) return;
  await (await getDb()).collection<AgentRunDoc>("agent_runs").insertOne(r);
}

export async function recentRuns(limit = 50): Promise<AgentRunDoc[]> {
  if (!dbConfigured()) return [];
  return (await getDb()).collection<AgentRunDoc>("agent_runs").find({}, { projection: { _id: 0 } }).sort({ at: -1 }).limit(limit).toArray();
}
