import { readFileSync } from "node:fs";
import { join } from "node:path";
import { archilConfigured, archilDisk, archilExec, archilGet, archilPut } from "@/lib/archil";
import { parseFraudCase } from "@/lib/fraudCase";
import { pinOk } from "@/lib/pin";

export const maxDuration = 120;

// POST /api/fraud/investigate (header x-trade-pin)
// The other branch calls this after it has flagged a transaction.
// Vercel writes the case onto the Archil disk and runs agents/fraud/investigate.mjs there.
// The route returns the investigation. It does not place, release, or notify.
export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });

  let body: unknown;
  try { body = await req.json(); } catch { return Response.json({ ok: false, reason: "body must be JSON" }, { status: 400 }); }
  const parsed = parseFraudCase(body);
  if (!parsed.ok) return Response.json({ ok: false, reason: parsed.reason }, { status: 400 });

  if (!archilConfigured()) return Response.json({ ok: false, reason: "Archil is not configured (ARCHIL_API_KEY and ARCHIL_DISK)" }, { status: 503 });
  if (!/^dsk-[0-9a-f]{16}$/.test(archilDisk()))
    return Response.json({ ok: false, reason: "ARCHIL_DISK must be a disk id (dsk- plus 16 hex characters)" }, { status: 503 });
  if (!process.env.GEMINI_API_KEY) return Response.json({ ok: false, reason: "GEMINI_API_KEY is not set" }, { status: 503 });

  const { caseId } = parsed.value;
  const outKey = `fraud-agent/outbox/${caseId}.json`;
  try {
    const existing = await archilGet(outKey);
    if (existing) return Response.json({ ok: true, cached: true, investigation: JSON.parse(existing) });

    const script = readFileSync(join(process.cwd(), "agents/fraud/investigate.mjs"), "utf8");
    await archilPut("fraud-agent/investigate.mjs", script, "text/javascript");
    await archilPut(`fraud-agent/inbox/${caseId}.json`, JSON.stringify(parsed.value), "application/json");

    const model = (process.env.FRAUD_MODEL || "gemini-4-hydrogen").replace(/[^a-zA-Z0-9._-]/g, "") || "gemini-4-hydrogen";
    const key = process.env.GEMINI_API_KEY;
    if (key.includes("'")) return Response.json({ ok: false, reason: "GEMINI_API_KEY cannot contain a single quote" }, { status: 503 });
    const command = `GEMINI_API_KEY='${key}' FRAUD_MODEL='${model}' node /mnt/archil/fraud-agent/investigate.mjs --case /mnt/archil/fraud-agent/inbox/${caseId}.json`;
    const exec = await archilExec(command);
    const investigation = parseStdout(exec.stdout);
    if (!investigation) {
      return Response.json({ ok: false, decision: "inconclusive", friction: "hold", reason: "Archil returned no investigation JSON", stderr: clip(exec.stderr) }, { status: 502 });
    }
    return Response.json({ ok: true, cached: false, exitCode: exec.exitCode, investigation });
  } catch (e) {
    return Response.json({ ok: false, decision: "inconclusive", friction: "hold", reason: safeReason(e) }, { status: 502 });
  }
}

function parseStdout(stdout: string): unknown {
  const start = stdout.indexOf("{");
  const end = stdout.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(stdout.slice(start, end + 1)); } catch { return null; }
}

function clip(s: string): string {
  return safeText(s).slice(0, 500);
}

function safeReason(e: unknown): string {
  return clip(e instanceof Error ? e.message : String(e));
}

function safeText(s: string): string {
  let out = s;
  for (const secret of [process.env.ARCHIL_API_KEY, process.env.GEMINI_API_KEY, process.env.ANTHROPIC_API_KEY, process.env.TRADE_PIN]) {
    if (secret) out = out.split(secret).join("***");
  }
  return out;
}
