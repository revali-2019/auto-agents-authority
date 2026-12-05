import { generateAuthenticationOptions } from "@simplewebauthn/server";
import { z } from "zod";
import { dbConfigured } from "@/lib/db";
import { loadState } from "@/lib/b2b/store";
import { col, RP_ID, saveFlow, type Approver } from "@/lib/webauthn";

// POST /api/b2b/approve/options {docId} -> Face ID challenge for one B2B payment waiting for a person
export async function POST(req: Request) {
  if (!dbConfigured()) return Response.json({ ok: false, reason: "database not set" }, { status: 503 });
  const b = z.object({ docId: z.string().max(40) }).safeParse(await req.json().catch(() => ({})));
  if (!b.success) return Response.json({ ok: false, reason: "bad request" }, { status: 400 });
  const s = await loadState();
  const doc = s.docs.find((d) => d.id === b.data.docId);
  if (!doc || doc.status !== "needs-approval") return Response.json({ ok: false, reason: "this payment is no longer waiting for approval" }, { status: 409 });
  const approvers = await (await col<Approver>("approvers")).find({}, { projection: { _id: 1, transports: 1 } }).toArray();
  if (!approvers.length) return Response.json({ ok: false, reason: "no approvers registered yet (Approvals tab → invite)" }, { status: 409 });
  const options = await generateAuthenticationOptions({
    rpID: RP_ID, userVerification: "required",
    allowCredentials: approvers.map((c) => ({ id: c._id, transports: c.transports })),
  });
  const flowId = await saveFlow(options.challenge, "approve", `b2b:${doc.id}`);
  return Response.json({ ok: true, flowId, options });
}
