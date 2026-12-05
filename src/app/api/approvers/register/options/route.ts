import { generateRegistrationOptions } from "@simplewebauthn/server";
import { dbConfigured } from "@/lib/db";
import { col, listApprovers, MAX_APPROVERS, RP_ID, RP_NAME, saveFlow, type Approver, type Invite } from "@/lib/webauthn";

// POST /api/approvers/register/options { invite } -> WebAuthn options for this approver's device
export async function POST(req: Request) {
  if (!dbConfigured()) return Response.json({ ok: false, reason: "database not set" }, { status: 503 });
  const { invite } = await req.json().catch(() => ({}));
  const inv = typeof invite === "string" ? await (await col<Invite>("invites")).findOne({ _id: invite }) : null;
  if (!inv || inv.used || inv.expiresAt.getTime() < Date.now()) return Response.json({ ok: false, reason: "this invite link is not valid (used or expired)" }, { status: 400 });
  if ((await listApprovers()).length >= MAX_APPROVERS) return Response.json({ ok: false, reason: `already ${MAX_APPROVERS} approvers` }, { status: 409 });
  const existing = await (await col<Approver>("approvers")).find({}, { projection: { _id: 1, transports: 1 } }).toArray();
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: RP_ID,
    userName: inv.name,
    attestationType: "none",
    excludeCredentials: existing.map((c) => ({ id: c._id, transports: c.transports as never })),
    authenticatorSelection: { residentKey: "preferred", userVerification: "required" },
  });
  const flowId = await saveFlow(options.challenge, "register", inv._id);
  return Response.json({ ok: true, name: inv.name, flowId, options });
}
