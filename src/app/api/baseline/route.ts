import { getAccount, alpacaConfigured } from "@/lib/alpaca";
import { resetBaseline } from "@/lib/baseline";
import { pinOk } from "@/lib/pin";

// POST /api/baseline (header x-trade-pin) -> set the starting balance to the current balance
export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  if (!alpacaConfigured()) return Response.json({ ok: false, reason: "Alpaca keys are not set" }, { status: 503 });
  const a = await getAccount();
  const b = await resetBaseline({ equity: Number(a.equity), cash: Number(a.cash) });
  return Response.json({ ok: true, baseline: b });
}
