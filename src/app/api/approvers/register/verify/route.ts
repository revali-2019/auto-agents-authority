import { verifyRegistrationResponse } from "@simplewebauthn/server";
import { dbConfigured } from "@/lib/db";
import { col, ORIGINS, RP_ID, takeFlow, type Approver, type Invite } from "@/lib/webauthn";

// POST /api/approvers/register/verify { invite, flowId, response } -> saves the approver's passkey
export async function POST(req: Request) {
  if (!dbConfigured()) return Response.json({ ok: false, reason: "database not set" }, { status: 503 });
  const { invite, flowId, response } = await req.json().catch(() => ({}));
  if (typeof invite !== "string") return Response.json({ ok: false, reason: "missing invite" }, { status: 400 });
  const challenge = await takeFlow(flowId, "register", invite);
  if (!challenge) return Response.json({ ok: false, reason: "registration expired; try again" }, { status: 400 });
  const invites = await col<Invite>("invites");
  // Use the invite exactly once.
  const inv = await invites.findOneAndUpdate({ _id: invite, used: false, expiresAt: { $gt: new Date() } }, { $set: { used: true } }, { returnDocument: "after" });
  if (!inv) return Response.json({ ok: false, reason: "this invite link is not valid (used or expired)" }, { status: 400 });
  try {
    const v = await verifyRegistrationResponse({ response, expectedChallenge: challenge, expectedOrigin: ORIGINS, expectedRPID: RP_ID, requireUserVerification: true });
    if (!v.verified) throw new Error("not verified");
    const c = v.registrationInfo.credential;
    await (await col<Approver>("approvers")).insertOne({
      _id: c.id, name: inv.name, publicKey: Buffer.from(c.publicKey).toString("base64url"), counter: c.counter, transports: c.transports, createdAt: new Date(),
    });
    return Response.json({ ok: true, name: inv.name });
  } catch (e) {
    await invites.updateOne({ _id: invite }, { $set: { used: false } }); // let them retry with the same link
    return Response.json({ ok: false, reason: (e as Error).message }, { status: 400 });
  }
}
