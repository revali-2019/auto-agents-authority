import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import { claimApproval, finishApproval, getApproval } from "@/lib/approvals";
import { executeOrder } from "@/lib/execute";
import { outcome, signal } from "@/lib/approvalRun";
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
  // Face ID passed and the approval is claimed: resume the paused workflow run, which places the order.
  if (a.runId && (await signal(id, { decision: "approved", approvedBy: cred.name }))) {
    const out = await outcome(a.runId);
    const after = await getApproval(id);
    if (!out?.body) return Response.json({ ok: true, decision: "approved", runId: a.runId, reason: "approved; the order is running", approvedBy: cred.name, approval: after }, { status: 202 });
    return Response.json({ ...out.body, runId: a.runId, approvedBy: cred.name, approval: after }, { status: out.body.ok ? 200 : 422 });
  }
  // No workflow run (or it already ended): place the order directly, same guard, same once-only id.
  const r = await executeOrder({ ...a.order, actor: a.actor, reason: a.agentReason, approvedBy: cred.name, approvalId: a._id, clientOrderId: `aaa-appr-${a._id}` });
  await finishApproval(id, r.body.ok ? "executed" : "failed", { decision: r.body.decision, rule: r.body.rule, reason: r.body.reason, order: r.body.order });
  const after = await getApproval(id);
  return Response.json({ ...r.body, approvedBy: cred.name, approval: after }, { status: r.httpStatus });
}
