// Face ID / passkeys for approvers. Credentials and one-time challenges live in MongoDB, not in a browser cookie,
// so an approver can approve from any page load on their own device.
import { randomBytes } from "node:crypto";
import { getDb } from "./db";

export const RP_ID = process.env.WEBAUTHN_RP_ID || "ea-auto-agents.vercel.app";
export const RP_NAME = "Auto Agents Authority";
export const ORIGINS = (process.env.WEBAUTHN_ORIGINS || `https://${RP_ID}`).split(",").map((s) => s.trim());
export const MAX_APPROVERS = 4;
const CHALLENGE_TTL_MS = 5 * 60_000;

export type Approver = { _id: string; name: string; publicKey: string; counter: number; transports?: string[]; createdAt: Date };
export type Invite = { _id: string; name: string; used: boolean; createdAt: Date; expiresAt: Date };
type Flow = { _id: string; challenge: string; purpose: "register" | "approve"; ref: string; expiresAt: Date };

export const col = async <T extends { _id: string }>(name: string) => (await getDb()).collection<T>(name);
export const newId = (bytes = 16) => randomBytes(bytes).toString("base64url");

export async function listApprovers(): Promise<{ id: string; name: string; createdAt: Date }[]> {
  const rows = await (await col<Approver>("approvers")).find({}, { projection: { name: 1, createdAt: 1 } }).sort({ createdAt: 1 }).toArray();
  return rows.map((r) => ({ id: r._id, name: r.name, createdAt: r.createdAt }));
}

/** Save a challenge for one ceremony; returns the flow id the browser sends back. */
export async function saveFlow(challenge: string, purpose: Flow["purpose"], ref: string): Promise<string> {
  const id = newId();
  await (await col<Flow>("webauthn_flows")).insertOne({ _id: id, challenge, purpose, ref, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) });
  return id;
}

/** One shot: the flow is deleted when read, so a challenge can never be replayed. */
export async function takeFlow(id: unknown, purpose: Flow["purpose"], ref: string): Promise<string | null> {
  if (typeof id !== "string") return null;
  const f = await (await col<Flow>("webauthn_flows")).findOneAndDelete({ _id: id });
  if (!f || f.purpose !== purpose || f.ref !== ref || f.expiresAt.getTime() < Date.now()) return null;
  return f.challenge;
}
