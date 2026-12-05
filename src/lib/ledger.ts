// Every order request and the guard's decision, in MongoDB (collection "orders"). No database = not logged.
import { dbConfigured, getDb } from "./db";

export type LedgerEntry = {
  at: Date; symbol: unknown; side: unknown; notional: unknown;
  decision: "allowed" | "blocked" | "broker-rejected";
  rule?: string; reason?: string;
  clientOrderId?: string; alpacaOrderId?: string; status?: string;
};

export async function record(e: LedgerEntry): Promise<void> {
  if (!dbConfigured()) return;
  await (await getDb()).collection<LedgerEntry>("orders").insertOne(e);
}

export async function recent(limit = 20): Promise<LedgerEntry[]> {
  if (!dbConfigured()) return [];
  return (await getDb()).collection<LedgerEntry>("orders").find({}, { projection: { _id: 0 } }).sort({ at: -1 }).limit(limit).toArray();
}
