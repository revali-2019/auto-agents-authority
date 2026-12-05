import { connection } from "next/server";
import { z } from "zod";
import { dbConfigured, safeError } from "@/lib/db";
import { pinOk } from "@/lib/pin";
import { advanceDays, AGENT_NAMES, approvePayment, runAgents } from "@/lib/b2b/engine";
import { seedState } from "@/lib/b2b/seed";
import { loadState, update } from "@/lib/b2b/store";

// GET  /api/b2b -> Zhen LLC: cash, vendors, clients, documents, agent log (simulated money)
// POST /api/b2b (PIN) {action: "run" | "advance" | "reset" | "approve", agent?, docId?, days?, by?}
//   agent = run just one agent (Sentinel | Paymaster | Collector), e.g. from its own process on Coder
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
  agent: z.enum(AGENT_NAMES).optional(),
});

export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  if (!dbConfigured()) return Response.json({ ok: false, reason: "database not set" }, { status: 503 });
  const b = Body.safeParse(await req.json().catch(() => ({})));
  if (!b.success) return Response.json({ ok: false, reason: "bad request" }, { status: 400 });
  try {
    let note = "", approvedOk = true;
    const s = await update((cur) => {
      const a = b.data.action;
      if (a === "reset") return seedState();
      if (a === "run") return runAgents(cur, new Date(), b.data.agent);
      if (a === "advance") return advanceDays(cur, b.data.days ?? 30);
      const r = approvePayment(cur, b.data.docId ?? "", b.data.by || "an approver");
      note = r.reason;
      approvedOk = r.ok;
      return r.state;
    });
    return Response.json({ ok: approvedOk, note, ...(approvedOk ? {} : { reason: note }), state: s });
  } catch (e) { return Response.json({ ok: false, reason: safeError(e) }, { status: 503 }); }
}
