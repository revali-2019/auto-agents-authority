import { connection } from "next/server";
import { getApproval } from "@/lib/approvals";
import { runStatus } from "@/lib/approvalRun";
import { dbConfigured } from "@/lib/db";

// GET /api/approvals/:id -> where a big order is: pending / executed / denied / expired, plus its workflow run status.
// Agents poll this after a 202 needs-approval.
export async function GET(_req: Request, ctx: RouteContext<"/api/approvals/[id]">) {
  await connection();
  if (!dbConfigured()) return Response.json({ ok: false, reason: "database not set" }, { status: 503 });
  const { id } = await ctx.params;
  const a = await getApproval(id);
  if (!a) return Response.json({ ok: false, reason: "no such approval" }, { status: 404 });
  return Response.json({ ok: true, approval: a, run: a.runId ? { id: a.runId, status: await runStatus(a.runId) } : null });
}
