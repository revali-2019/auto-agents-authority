import { connection } from "next/server";
import { dbConfigured } from "@/lib/db";
import { listApprovals } from "@/lib/approvals";

// GET /api/approvals -> recent approval requests (pending first in the UI)
export async function GET() {
  await connection();
  if (!dbConfigured()) return Response.json({ ok: true, approvals: [] });
  return Response.json({ ok: true, approvals: await listApprovals(10) });
}
