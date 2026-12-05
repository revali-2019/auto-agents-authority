import { connection } from "next/server";
import { dbConfigured } from "@/lib/db";
import { pinOk } from "@/lib/pin";
import { claimNext } from "@/lib/tasks";
import { caller, checkIn } from "@/lib/fleet";

// GET /api/atlas/next (PIN) -> Atlas on Coder asks for work; gets the oldest open task (claimed atomically) or none.
export async function GET(req: Request) {
  await connection();
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  if (!dbConfigured()) return Response.json({ ok: false, reason: "database not set" }, { status: 503 });
  const by = (req.headers.get("x-agent") ?? "atlas").slice(0, 60);
  const task = await claimNext(by);
  await checkIn(caller(req, "Atlas"), "trading", "Rebalancer: does the trade tasks you give it", task ? `took task ${task._id}` : undefined, task ? "task" : undefined).catch(() => {});
  return Response.json({ ok: true, task });
}
