import { connection } from "next/server";
import { z } from "zod";
import { dbConfigured, safeError } from "@/lib/db";
import { pinOk } from "@/lib/pin";
import { caller, checkIn, listFleet } from "@/lib/fleet";

// GET  /api/fleet -> agents running on Coder (or elsewhere), last seen, last action
// POST /api/fleet (PIN) {desk, role, action?, decision?} -> check in (headers x-agent, x-agent-runtime, x-agent-workspace, x-agent-host)
export async function GET() {
  await connection();
  if (!dbConfigured()) return Response.json({ ok: true, agents: [] });
  try { return Response.json({ ok: true, now: new Date(), agents: await listFleet() }); }
  catch (e) { return Response.json({ ok: false, reason: safeError(e) }, { status: 503 }); }
}

const Body = z.object({ desk: z.enum(["trading", "b2b"]), role: z.string().max(80), action: z.string().max(200).optional(), decision: z.string().max(40).optional() });

export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  const b = Body.safeParse(await req.json().catch(() => ({})));
  if (!b.success) return Response.json({ ok: false, reason: "bad request" }, { status: 400 });
  try { await checkIn(caller(req, "agent"), b.data.desk, b.data.role, b.data.action, b.data.decision); return Response.json({ ok: true }); }
  catch (e) { return Response.json({ ok: false, reason: safeError(e) }, { status: 503 }); }
}
