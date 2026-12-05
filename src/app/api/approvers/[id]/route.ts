import { pinOk } from "@/lib/pin";
import { col, type Approver } from "@/lib/webauthn";

// DELETE /api/approvers/:id (PIN) -> remove an approver's passkey (frees a seat)
export async function DELETE(req: Request, ctx: RouteContext<"/api/approvers/[id]">) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  const { id } = await ctx.params;
  const r = await (await col<Approver>("approvers")).deleteOne({ _id: id });
  return Response.json(r.deletedCount ? { ok: true } : { ok: false, reason: "no such approver" }, { status: r.deletedCount ? 200 : 404 });
}
