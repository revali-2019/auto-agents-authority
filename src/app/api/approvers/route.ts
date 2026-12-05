import { connection } from "next/server";
import { dbConfigured } from "@/lib/db";
import { listApprovers, MAX_APPROVERS } from "@/lib/webauthn";

// GET /api/approvers -> names of registered approvers (no keys)
export async function GET() {
  await connection();
  if (!dbConfigured()) return Response.json({ ok: false, reason: "database not set" }, { status: 503 });
  return Response.json({ ok: true, max: MAX_APPROVERS, approvers: await listApprovers() });
}
