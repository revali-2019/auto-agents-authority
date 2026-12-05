import { connection } from "next/server";
import { summarize } from "@/lib/fraud";
import { recipeFor } from "@/lib/investigate/recipes";
import { loadTransactions } from "@/lib/transactions";

// GET /api/transactions[?sample=0] -> the last 200 real order requests plus 45 made-up sample ones (hide them with ?sample=0).
// Each row has a fraud score, a class and the signals behind it. Sample rows carry `sample: true`; they are never in MongoDB.
export async function GET(req: Request) {
  await connection();
  const wantSample = new URL(req.url).searchParams.get("sample") !== "0";
  const { real, sample, db, dbReason } = await loadTransactions({ sample: wantSample });
  if (db === "error" && !wantSample) return Response.json({ ok: false, reason: dbReason }, { status: 503 });
  // recipe: the investigation workflow a flagged row would get (src/lib/investigate/recipes.ts); none for unflagged rows.
  const transactions = [...real, ...sample].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
    .map((t) => ({ ...t, recipe: recipeFor(t)?.id }));
  return Response.json({ ok: true, db, dbReason, sample: { on: wantSample, count: sample.length }, transactions, summary: summarize(transactions) });
}
