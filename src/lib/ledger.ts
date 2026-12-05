// Every order request, each step it went through, and the guard's decision, in MongoDB (collection "orders").
// No database = not logged.
import { dbConfigured, getDb } from "./db";

/** One step in an order's path: request -> guard -> broker -> fill. */
export type Step = { at: Date; step: "request" | "guard" | "approval" | "broker" | "fill" | "logged"; ok: boolean; note: string; wait?: boolean };

export type LedgerEntry = {
  at: Date; symbol: unknown; side: unknown; notional: unknown;
  decision: "allowed" | "blocked" | "broker-rejected" | "pending-approval";
  rule?: string; reason?: string;
  clientOrderId?: string; alpacaOrderId?: string; status?: string;
  filledQty?: number; avgPrice?: number | null;
  actor?: "human" | "agent"; agentName?: string; agentReason?: string; approvalId?: string; approvedBy?: string;
  steps: Step[];
};

export async function record(e: LedgerEntry): Promise<void> {
  if (!dbConfigured()) return;
  await (await getDb()).collection<LedgerEntry>("orders").insertOne(e);
}

export async function recent(limit = 20): Promise<LedgerEntry[]> {
  if (!dbConfigured()) return [];
  return (await getDb()).collection<LedgerEntry>("orders").find({}, { projection: { _id: 0 } }).sort({ at: -1 }).limit(limit).toArray();
}

/** Like recent(), but deeper and with each row's id, for the Transactions page. */
export async function history(limit = 200): Promise<(LedgerEntry & { id: string })[]> {
  if (!dbConfigured()) return [];
  const rows = await (await getDb()).collection<LedgerEntry>("orders").find({}).sort({ at: -1 }).limit(limit).toArray();
  return rows.map(({ _id, ...r }) => ({ ...r, id: String(_id) }));
}
