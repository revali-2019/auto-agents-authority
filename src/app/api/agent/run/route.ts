import { alpacaConfigured } from "@/lib/alpaca";
import { decide } from "@/lib/agent";
import { logRun } from "@/lib/agentlog";
import { executeOrder } from "@/lib/execute";
import { attachRun } from "@/lib/approvalRun";
import { pinOk } from "@/lib/pin";

// POST /api/agent/run (header x-trade-pin): Atlas proposes one action; a buy/sell goes through the guard like any order.
// Every run is saved to "agent_runs" for the Agent history tab.
export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  if (!alpacaConfigured()) return Response.json({ ok: false, reason: "Alpaca keys are not set" }, { status: 503 });
  const t0 = Date.now();
  const d = await decide();
  if (!d.ok) {
    await logRun({ at: new Date(), ok: false, outcome: "error", detail: d.reason, ms: Date.now() - t0 }).catch(() => {});
    return Response.json({ ok: false, reason: d.reason }, { status: 503 });
  }
  const p = d.proposal;
  const snapshot = { cash: d.snapshot.cash, equity: d.snapshot.equity, positions: d.snapshot.positions.map((x) => ({ symbol: x.symbol, value: x.value })) };
  if (p.action === "hold") {
    await logRun({ at: new Date(), ok: true, brain: d.brain, ...p, outcome: "held", snapshot, ms: Date.now() - t0 }).catch(() => {});
    return Response.json({ ok: true, brain: d.brain, proposal: p, decision: "hold" });
  }
  const r = await attachRun(await executeOrder({ symbol: p.symbol, side: p.action, notional: p.notional, actor: "agent", reason: p.reason }));
  const b = r.body as { decision?: string; rule?: string; reason?: string; approvalId?: string; order?: { avgPrice?: number | null } };
  await logRun({
    at: new Date(), ok: true, brain: d.brain, ...p, outcome: (b.decision ?? "error") as never, rule: b.rule, detail: b.reason,
    approvalId: b.approvalId, avgPrice: b.order?.avgPrice ?? null, snapshot, ms: Date.now() - t0,
  }).catch(() => {});
  return Response.json({ ...r.body, brain: d.brain, proposal: p }, { status: r.httpStatus });
}
