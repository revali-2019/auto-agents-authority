import { z } from "zod";
import { alpacaConfigured } from "@/lib/alpaca";
import { attachRun } from "@/lib/approvalRun";
import { dbConfigured, safeError } from "@/lib/db";
import { executeOrder } from "@/lib/execute";
import { caller, checkIn, claimOrderSlot } from "@/lib/fleet";
import { pinOk } from "@/lib/pin";

// POST /api/fleet/order (PIN, header x-agent) {symbol, side, notional, reason, role}
// A trading agent on Coder proposes one order. It goes through the same guard as everyone (over $1,000 waits for Face ID,
// over $5,000 never). Each agent may place at most one order per 30 s. Inputs are NOT trusted: the guard validates them.
const COOL_MS = 30_000;
const Body = z.object({ symbol: z.unknown(), side: z.unknown(), notional: z.unknown(), reason: z.string().max(300), role: z.string().max(80) });

export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  if (!alpacaConfigured() || !dbConfigured()) return Response.json({ ok: false, reason: "broker or database not set" }, { status: 503 });
  const b = Body.safeParse(await req.json().catch(() => ({})));
  if (!b.success) return Response.json({ ok: false, reason: "bad request" }, { status: 400 });
  const c = caller(req, "agent");
  try {
    await checkIn(c, "trading", b.data.role);
    if (!(await claimOrderSlot(c.name, COOL_MS))) return Response.json({ ok: false, decision: "cooldown", reason: "one order per 30 s per agent" }, { status: 429 });
    const where = c.runtime === "coder" ? "on Coder" : c.runtime;
    const r = await attachRun(await executeOrder({ symbol: b.data.symbol, side: b.data.side, notional: b.data.notional, actor: "agent", reason: b.data.reason, agentName: `${c.name} (${where})` }));
    const body = r.body as { decision?: string; rule?: string };
    const what = `${String(b.data.side)} $${String(b.data.notional)} ${String(b.data.symbol)}`;
    await checkIn(c, "trading", b.data.role, `${what} → ${body.decision}${body.rule ? ` [${body.rule}]` : ""}`, body.decision);
    return Response.json(r.body, { status: r.httpStatus });
  } catch (e) { return Response.json({ ok: false, reason: safeError(e) }, { status: 503 }); }
}
