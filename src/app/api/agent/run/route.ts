import { alpacaConfigured } from "@/lib/alpaca";
import { decide } from "@/lib/agent";
import { executeOrder } from "@/lib/execute";
import { pinOk } from "@/lib/pin";

// POST /api/agent/run (header x-trade-pin): Atlas proposes one action; a buy/sell goes through the guard like any order.
export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  if (!alpacaConfigured()) return Response.json({ ok: false, reason: "Alpaca keys are not set" }, { status: 503 });
  const d = await decide();
  if (!d.ok) return Response.json({ ok: false, reason: d.reason }, { status: 503 });
  const p = d.proposal;
  if (p.action === "hold") return Response.json({ ok: true, proposal: p, decision: "hold" });
  const r = await executeOrder({ symbol: p.symbol, side: p.action, notional: p.notional, actor: "agent", reason: p.reason });
  return Response.json({ ...r.body, proposal: p }, { status: r.httpStatus === 200 ? 200 : r.httpStatus });
}
