// Zhen LLC simulation state: one MongoDB document (collection "b2b", _id "state").
// Saves are conditional on the revision we loaded, so agents running at the same time
// (e.g. three processes on Coder) never overwrite each other: the loser reloads and retries.
import { getDb } from "../db";
import { seedState } from "./seed";
import type { B2BState } from "./types";

const coll = async () => (await getDb()).collection<B2BState>("b2b");

export async function loadState(): Promise<B2BState> {
  const c = await coll();
  const s = await c.findOne({ _id: "state" });
  if (s) return s;
  const fresh = { ...seedState(), rev: 0 };
  await c.insertOne(fresh).catch(() => {});
  return (await c.findOne({ _id: "state" })) ?? fresh;
}

/** Load, change, save; retried if someone else saved in between. */
export async function update(change: (s: B2BState) => B2BState, tries = 5): Promise<B2BState> {
  const c = await coll();
  for (let i = 0; i < tries; i++) {
    const cur = await loadState();
    const rev = cur.rev ?? 0;
    const next = change(cur);
    next.rev = rev + 1;
    if (next.events.length > 300) next.events = next.events.slice(-300);
    const r = await c.replaceOne({ _id: "state", ...(cur.rev === undefined ? { rev: { $exists: false } } : { rev }) }, next);
    if (r.modifiedCount === 1) return next;
    await new Promise((res) => setTimeout(res, 50 + Math.random() * 150));
  }
  throw new Error("busy: another agent kept saving; try again");
}
