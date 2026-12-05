import { verifyAuthenticationResponse } from "@simplewebauthn/server";
import { approvePayment } from "@/lib/b2b/engine";
import { update } from "@/lib/b2b/store";
import { safeError } from "@/lib/db";
import { col, ORIGINS, RP_ID, takeFlow, type Approver } from "@/lib/webauthn";

// POST /api/b2b/approve/verify {docId, flowId, response} -> checks Face ID, then the payment goes through the guard again
export async function POST(req: Request) {
  const { docId, flowId, response } = await req.json().catch(() => ({}));
  if (typeof docId !== "string") return Response.json({ ok: false, reason: "bad request" }, { status: 400 });
  const challenge = await takeFlow(flowId, "approve", `b2b:${docId}`);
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
  try {
    let r = { ok: false, reason: "" };
    // approvePayment only acts on a doc still at needs-approval, and the save is conditional on rev: no double payment.
    const s = await update((cur) => { const x = approvePayment(cur, docId, cred.name); r = x; return x.state; });
    return Response.json({ ok: r.ok, reason: r.reason, approvedBy: cred.name, state: s }, { status: r.ok ? 200 : 422 });
  } catch (e) { return Response.json({ ok: false, reason: safeError(e) }, { status: 503 }); }
}
