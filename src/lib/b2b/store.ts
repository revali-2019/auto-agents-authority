// Zhen LLC simulation state: one MongoDB document (collection "b2b", _id "state").
import { getDb } from "../db";
import { seedState } from "./seed";
import type { B2BState } from "./types";

const coll = async () => (await getDb()).collection<B2BState>("b2b");

export async function loadState(): Promise<B2BState> {
  const c = await coll();
  const s = await c.findOne({ _id: "state" });
  if (s) return s;
  const fresh = seedState();
  await c.insertOne(fresh);
  return fresh;
}
export async function saveState(s: B2BState) {
  if (s.events.length > 300) s.events = s.events.slice(-300);
  await (await coll()).replaceOne({ _id: "state" }, s, { upsert: true });
}
