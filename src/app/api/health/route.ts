import { connection } from "next/server";
import { dbConfigured, getDb, safeError } from "@/lib/db";

// GET /api/health -> { ok, db: "not configured" | "connected" | "error", ... }
export async function GET() {
  await connection(); // run per request, never prerendered
  if (!dbConfigured()) return Response.json({ ok: true, db: "not configured" });
  const t0 = Date.now();
  try {
    await (await getDb()).command({ ping: 1 });
    return Response.json({ ok: true, db: "connected", ms: Date.now() - t0 });
  } catch (e) {
    return Response.json({ ok: false, db: "error", reason: safeError(e) }, { status: 503 });
  }
}
