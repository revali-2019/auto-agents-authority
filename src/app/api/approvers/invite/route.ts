import { pinOk } from "@/lib/pin";
import { dbConfigured } from "@/lib/db";
import { col, listApprovers, MAX_APPROVERS, newId, type Invite } from "@/lib/webauthn";

// POST /api/approvers/invite { name } (PIN) -> one-time link an approver opens on their phone to register Face ID
export async function POST(req: Request) {
  if (!pinOk(req.headers.get("x-trade-pin"))) return Response.json({ ok: false, reason: "trade PIN missing or wrong" }, { status: 401 });
  if (!dbConfigured()) return Response.json({ ok: false, reason: "database not set" }, { status: 503 });
  const { name } = await req.json().catch(() => ({}));
  const clean = typeof name === "string" ? name.trim().slice(0, 40) : "";
  if (!clean) return Response.json({ ok: false, reason: "give the approver a name" }, { status: 400 });
  if ((await listApprovers()).length >= MAX_APPROVERS) return Response.json({ ok: false, reason: `already ${MAX_APPROVERS} approvers` }, { status: 409 });
  const code = newId(12);
  await (await col<Invite>("invites")).insertOne({ _id: code, name: clean, used: false, createdAt: new Date(), expiresAt: new Date(Date.now() + 24 * 3600_000) });
  const origin = new URL(req.url).origin;
  return Response.json({ ok: true, name: clean, link: `${origin}/approve?invite=${code}` });
}
