import { connection } from "next/server";
import { INVESTIGATOR_MODEL, investigate, investigatorMode, openCase } from "@/lib/investigate";
import { RECIPES, recipeInfo } from "@/lib/investigate/recipes";
import type { InvestigationEvent } from "@/lib/investigate/types";
import { pinOk } from "@/lib/pin";

// The fraud investigation agent. Read-only: its tools only read the ledger, and its verdict is advice that changes nothing.
// GET  /api/investigate             -> which investigator runs ("claude" with ANTHROPIC_API_KEY, else "demo") and the workflows.
// POST /api/investigate { id }      -> investigates one flagged transaction and streams the run as NDJSON, one event per line
//                                      (types in src/lib/investigate/types.ts). Claude mode needs the trade PIN (x-trade-pin): it costs money.
export const maxDuration = 300;

export async function GET() {
  await connection();
  const mode = investigatorMode();
  return Response.json({ ok: true, mode, ...(mode === "claude" ? { model: INVESTIGATOR_MODEL } : {}), needsPin: mode === "claude", recipes: RECIPES.map(recipeInfo) });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!/^[\w-]{1,64}$/.test(id)) return Response.json({ ok: false, reason: "transaction id missing" }, { status: 400 });
  if (investigatorMode() === "claude" && !pinOk(req.headers.get("x-trade-pin"))) {
    return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  }
  const opened = await openCase(id);
  if (!opened.ok) return Response.json({ ok: false, reason: opened.reason }, { status: opened.status });

  // Stop the run when the person presses Stop, closes the modal or leaves: req.signal covers a dropped connection, cancel() a closed reader.
  const stop = new AbortController();
  req.signal.addEventListener("abort", () => stop.abort(), { once: true });
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (e: InvestigationEvent) => {
        if (stop.signal.aborted) return;
        try { controller.enqueue(enc.encode(JSON.stringify(e) + "\n")); } catch { stop.abort(); }
      };
      await investigate(opened.case, opened.recipe, emit, stop.signal);
      try { controller.close(); } catch { /* already closed by the client */ }
    },
    cancel() { stop.abort(); },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
}
