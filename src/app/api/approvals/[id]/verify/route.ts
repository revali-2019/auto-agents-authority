import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import { claimApproval, finishApproval, getApproval } from "@/lib/approvals";
import { executeOrder } from "@/lib/execute";
import { col, ORIGINS, RP_ID, takeFlow, type Approver } from "@/lib/webauthn";

// POST /api/approvals/:id/verify { flowId, response } -> checks the Face ID, then runs the order through the guard again
export async function POST(req: Request, ctx: RouteContext<"/api/approvals/[id]/verify">) {
  const { id } = await ctx.params;
  const { flowId, response } = await req.json().catch(() => ({}));
  const challenge = await takeFlow(flowId, "approve", id);
  if (!challenge) return Response.json({ ok: false, reason: "approval expired; tap Approve again" }, { status: 400 });
  const approvers = await col<Approver>("approvers");
  const cred = typeof response?.id === "string" ? await approvers.findOne({ _id: response.id }) : null;
  if (!cred) return Response.json({ ok: false, reason: "this device is not a registered approver" }, { status: 403 });
  try {
    const v = await verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: ORIGINS, expectedRPID: RP_ID, requireUserVerification: true,
      credential: { id: cred._id, publicKey: Buffer.from(cred.publicKey, "base64url"), counter: cred.counter, transports: cred.transports },
    });
    if (!v.verified) throw new Error("Face ID not verified");
    await approvers.updateOne({ _id: cred._id }, { $set: { counter: v.authenticationInfo.newCounter } });
  } catch (e) {
    return Response.json({ ok: false, reason: (e as Error).message }, { status: 403 });
  }
  const a = await claimApproval(id, cred.name);
  if (!a) return Response.json({ ok: false, reason: "already decided or expired" }, { status: 409 });
  const r = await executeOrder({ ...a.order, actor: a.actor, reason: a.agentReason, approvedBy: cred.name, approvalId: a._id });
  await finishApproval(id, r.body.ok ? "executed" : "failed", { decision: r.body.decision, rule: r.body.rule, reason: r.body.reason, order: r.body.order });
  const after = await getApproval(id);
  return Response.json({ ...r.body, approvedBy: cred.name, approval: after }, { status: r.httpStatus });
}
