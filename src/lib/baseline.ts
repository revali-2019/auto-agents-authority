// The starting balance we compare against ("initial balance"). Saved once in MongoDB (settings/_id "baseline");
// reset on request. No database = the current balance is shown as the start.
import { dbConfigured, getDb } from "./db";

export type Baseline = { equity: number; cash: number; at: Date };
type Doc = Baseline & { _id: string };

async function col() { return (await getDb()).collection<Doc>("settings"); }

export async function getBaseline(): Promise<Baseline | null> {
  if (!dbConfigured()) return null;
  const d = await (await col()).findOne({ _id: "baseline" });
  return d ? { equity: d.equity, cash: d.cash, at: d.at } : null;
}

/** Save the first balance we see; later calls keep the original. */
export async function ensureBaseline(now: { equity: number; cash: number }): Promise<Baseline | null> {
  if (!dbConfigured()) return null;
  const c = await col();
  await c.updateOne({ _id: "baseline" }, { $setOnInsert: { ...now, at: new Date() } }, { upsert: true });
  return getBaseline();
}

export async function resetBaseline(now: { equity: number; cash: number }): Promise<Baseline | null> {
  if (!dbConfigured()) return null;
  await (await col()).updateOne({ _id: "baseline" }, { $set: { ...now, at: new Date() } }, { upsert: true });
  return getBaseline();
}
