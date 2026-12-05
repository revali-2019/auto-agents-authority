import { connection } from "next/server";
import { AlpacaError, alpacaConfigured, getAccount, getPositions } from "@/lib/alpaca";

// GET /api/account -> paper account summary + crypto positions
export async function GET() {
  await connection();
  if (!alpacaConfigured()) return Response.json({ ok: false, reason: "Alpaca keys are not set" }, { status: 503 });
  try {
    const [a, pos] = await Promise.all([getAccount(), getPositions()]);
    return Response.json({
      ok: true,
      paper: true,
      status: a.status,
      cash: Number(a.cash),
      equity: Number(a.equity),
      dayPL: Number(a.equity) - Number(a.last_equity),
      positions: pos.map((p) => ({ symbol: p.symbol, qty: Number(p.qty), value: Number(p.market_value), unrealizedPL: Number(p.unrealized_pl), price: Number(p.current_price) })),
    });
  } catch (e) {
    const status = e instanceof AlpacaError ? 502 : 500;
    return Response.json({ ok: false, reason: (e as Error).message }, { status });
  }
}
