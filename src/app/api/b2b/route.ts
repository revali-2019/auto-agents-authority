import { connection } from "next/server";
import { z } from "zod";
import { dbConfigured, safeError } from "@/lib/db";
import { pinOk } from "@/lib/pin";
import { advanceDays, approvePayment, runAgents } from "@/lib/b2b/engine";
import { seedState } from "@/lib/b2b/seed";
import { loadState, saveState } from "@/lib/b2b/store";

// GET  /api/b2b -> Zhen LLC: cash, vendors, clients, documents, agent log (simulated money)
// POST /api/b2b (PIN) {action: "run" | "advance" | "reset" | "approve", docId?, days?, by?}
export async function GET() {
  await connection();
  if (!dbConfigured()) return Response.json({ ok: true, state: seedState() });
  try { return Response.json({ ok: true, state: await loadState() }); }
  catch (e) { return Response.json({ ok: false, reason: safeError(e) }, { status: 503 }); }
}

const Body = z.object({
  action: z.enum(["run", "advance", "reset", "approve"]),
  docId: z.string().max(40).optional(),
  days: z.number().int().min(1).max(90).optional(),
  by: z.string().max(40).optional(),
});

export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  if (!dbConfigured()) return Response.json({ ok: false, reason: "database not set" }, { status: 503 });
  const b = Body.safeParse(await req.json().catch(() => ({})));
  if (!b.success) return Response.json({ ok: false, reason: "bad request" }, { status: 400 });
  try {
    let s = await loadState();
    let note = "";
    if (b.data.action === "reset") s = seedState();
    if (b.data.action === "run") s = runAgents(s);
    if (b.data.action === "advance") s = advanceDays(s, b.data.days ?? 30);
    if (b.data.action === "approve") {
      const r = approvePayment(s, b.data.docId ?? "", b.data.by || "an approver");
      s = r.state; note = r.reason;
    }
    await saveState(s);
    return Response.json({ ok: true, note, state: s });
  } catch (e) { return Response.json({ ok: false, reason: safeError(e) }, { status: 503 }); }
}
