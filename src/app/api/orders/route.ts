import { connection } from "next/server";
import { alpacaConfigured } from "@/lib/alpaca";
import { executeOrder } from "@/lib/execute";
import { attachRun } from "@/lib/approvalRun";
import { recent } from "@/lib/ledger";
import { pinOk } from "@/lib/pin";
import { safeError } from "@/lib/db";

// GET /api/orders -> the last 20 order requests and decisions (from MongoDB)
export async function GET() {
  await connection();
  try {
    return Response.json({ ok: true, orders: await recent(20) });
  } catch (e) {
    return Response.json({ ok: false, reason: safeError(e) }, { status: 503 });
  }
}

// POST /api/orders { symbol, side, notional } with header x-trade-pin -> guard -> Alpaca paper -> ledger
export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  if (!alpacaConfigured()) return Response.json({ ok: false, reason: "Alpaca keys are not set" }, { status: 503 });
  const body = await req.json().catch(() => ({}));
  const r = await attachRun(await executeOrder({ symbol: body?.symbol, side: body?.side, notional: body?.notional, actor: "human" }));
  return Response.json(r.body, { status: r.httpStatus });
}
