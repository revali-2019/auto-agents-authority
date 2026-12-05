import { generateAuthenticationOptions } from "@simplewebauthn/server";
import { getApproval } from "@/lib/approvals";
import { col, RP_ID, saveFlow, type Approver } from "@/lib/webauthn";

// POST /api/approvals/:id/options -> Face ID challenge for THIS approval (any registered approver may answer)
export async function POST(_req: Request, ctx: RouteContext<"/api/approvals/[id]/options">) {
  const { id } = await ctx.params;
  const a = await getApproval(id);
  if (!a || a.status !== "pending" || a.expiresAt.getTime() < Date.now()) return Response.json({ ok: false, reason: "this request is no longer waiting for approval" }, { status: 409 });
  const approvers = await (await col<Approver>("approvers")).find({}, { projection: { _id: 1, transports: 1 } }).toArray();
  if (!approvers.length) return Response.json({ ok: false, reason: "no approvers registered yet" }, { status: 409 });
  const options = await generateAuthenticationOptions({
    rpID: RP_ID,
    userVerification: "required",
    allowCredentials: approvers.map((c) => ({ id: c._id, transports: c.transports })),
  });
  const flowId = await saveFlow(options.challenge, "approve", id);
  return Response.json({ ok: true, flowId, options });
}
