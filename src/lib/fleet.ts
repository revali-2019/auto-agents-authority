// Agents running outside the app (on Coder workspaces) check in here, so the screens can show who is live and where.
// Agents hold only the app URL and the PIN: no Alpaca or Mongo keys, and no way to approve.
import { getDb } from "./db";

export type FleetAgent = {
  _id: string;            // agent name, e.g. "Scout"
  desk: "trading" | "b2b";
  role: string;
  runtime: string;        // "coder" when CODER is set in the workspace, else "local"
  workspace?: string;
  host?: string;
  lastSeen: Date;
  lastAction?: string;
  lastDecision?: string;
  lastOrderAt?: Date;
  actions: number;
};

const col = async () => (await getDb()).collection<FleetAgent>("agent_fleet");
const clip = (s: string | null | undefined, n = 60) => (s ?? "").slice(0, n) || undefined;

/** Who is calling, from the headers every Coder agent sends. */
export function caller(req: Request, fallback: string) {
  const h = req.headers;
  return {
    name: clip(h.get("x-agent"), 40)?.replace(/@.*$/, "") ?? fallback,
    runtime: clip(h.get("x-agent-runtime"), 20) ?? "unknown",
    workspace: clip(h.get("x-agent-workspace")),
    host: clip(h.get("x-agent-host")),
  };
}

export async function checkIn(c: ReturnType<typeof caller>, desk: FleetAgent["desk"], role: string, action?: string, decision?: string) {
  await (await col()).updateOne(
    { _id: c.name },
    { $set: { desk, role, runtime: c.runtime, workspace: c.workspace, host: c.host, lastSeen: new Date(), ...(action ? { lastAction: action.slice(0, 200), lastDecision: decision } : {}) },
      $inc: { actions: decision ? 1 : 0 } },
    { upsert: true },
  );
}

/** One order per agent per cool-down, claimed atomically (stops a looping agent from flooding the broker). */
export async function claimOrderSlot(name: string, coolMs: number): Promise<boolean> {
  const now = new Date();
  const r = await (await col()).updateOne(
    { _id: name, $or: [{ lastOrderAt: { $exists: false } }, { lastOrderAt: { $lt: new Date(now.getTime() - coolMs) } }] },
    { $set: { lastOrderAt: now } },
  );
  return r.modifiedCount === 1;
}

/** Agents seen in the last 30 minutes (older ones are gone from the screen, not from the database). */
export async function listFleet() {
  return (await col()).find({ lastSeen: { $gt: new Date(Date.now() - 30 * 60_000) } }).sort({ desk: -1, _id: 1 }).limit(30).toArray();
}
