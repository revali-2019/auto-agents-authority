import { denyApproval } from "@/lib/approvals";

// POST /api/approvals/:id/deny -> saying no needs no Face ID (it only adds caution)
export async function POST(_req: Request, ctx: RouteContext<"/api/approvals/[id]/deny">) {
  const { id } = await ctx.params;
  const ok = await denyApproval(id, "an approver");
  return Response.json(ok ? { ok: true } : { ok: false, reason: "already decided or expired" }, { status: ok ? 200 : 409 });
}
