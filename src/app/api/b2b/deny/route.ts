import { z } from "zod";
import { dbConfigured, safeError } from "@/lib/db";
import { denyPayment } from "@/lib/b2b/engine";
import { update } from "@/lib/b2b/store";

// POST /api/b2b/deny {docId} -> a person refuses a payment waiting for approval. Adds caution only, so no Face ID
// (same as denying a trade).
export async function POST(req: Request) {
  if (!dbConfigured()) return Response.json({ ok: false, reason: "database not set" }, { status: 503 });
  const b = z.object({ docId: z.string().max(40) }).safeParse(await req.json().catch(() => ({})));
  if (!b.success) return Response.json({ ok: false, reason: "bad request" }, { status: 400 });
  try {
    let r = { ok: false, reason: "" };
    const s = await update((cur) => { const x = denyPayment(cur, b.data.docId, "an approver"); r = x; return x.state; });
    return Response.json({ ok: r.ok, reason: r.reason, state: s }, { status: r.ok ? 200 : 409 });
  } catch (e) { return Response.json({ ok: false, reason: safeError(e) }, { status: 503 }); }
}
