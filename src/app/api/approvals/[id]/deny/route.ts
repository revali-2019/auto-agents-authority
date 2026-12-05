import { denyApproval } from "@/lib/approvals";
import { signal } from "@/lib/approvalRun";

// POST /api/approvals/:id/deny -> saying no needs no Face ID (it only adds caution)
export async function POST(_req: Request, ctx: RouteContext<"/api/approvals/[id]/deny">) {
  const { id } = await ctx.params;
  const ok = await denyApproval(id, "an approver");
  if (ok) await signal(id, { decision: "denied", by: "an approver" }); // ends the waiting workflow run
  return Response.json(ok ? { ok: true } : { ok: false, reason: "already decided or expired" }, { status: ok ? 200 : 409 });
}
