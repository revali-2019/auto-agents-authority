import { connection } from "next/server";
import { recentRuns } from "@/lib/agentlog";
import { safeError } from "@/lib/db";

// GET /api/agent/runs -> Atlas's last 50 runs (proposal, reason, outcome)
export async function GET() {
  await connection();
  try { return Response.json({ ok: true, runs: await recentRuns(50) }); }
  catch (e) { return Response.json({ ok: false, reason: safeError(e) }, { status: 503 }); }
}
