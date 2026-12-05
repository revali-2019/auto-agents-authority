"use client";
// B2B payments waiting for a person (over $10,000). Approve = Face ID on a registered approver's phone; Deny = no Face ID.
import { useEffect, useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import type { B2BState, Doc } from "@/lib/b2b/types";

const usd = (n?: number) => (n ?? 0).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export type B2BResult = { ok: boolean; text: string; state?: B2BState };

/** Face ID approval of one B2B payment. The server re-runs the payment guard after the approval. */
export async function approveB2B(d: Doc): Promise<B2BResult> {
  try {
    const o = await (await fetch("/api/b2b/approve/options", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ docId: d.id }) })).json();
    if (!o.ok) return { ok: false, text: o.reason };
    const response = await startAuthentication({ optionsJSON: o.options });
    const v = await (await fetch("/api/b2b/approve/verify", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ docId: d.id, flowId: o.flowId, response }) })).json();
    if (v.ok) return { ok: true, text: `Approved by ${v.approvedBy}. ${d.number} paid ${usd(d.proposedAmount ?? d.amount)}.`, state: v.state };
    return { ok: false, text: v.approvedBy ? `Approved by ${v.approvedBy}, but the guard then blocked it: ${v.reason}` : v.reason ?? "Approval failed", state: v.state };
  } catch (e) {
    const err = e as Error;
    return { ok: false, text: err.name === "NotAllowedError" ? "Face ID cancelled." : err.message };
  }
}

export async function denyB2B(d: Doc): Promise<B2BResult> {
  const j = await (await fetch("/api/b2b/deny", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ docId: d.id }) })).json().catch(() => ({}));
  return j.ok ? { ok: true, text: `Denied. ${d.number} will not be paid.`, state: j.state } : { ok: false, text: j.reason ?? "Could not deny" };
}

/** List of B2B payments waiting for approval. compact = only shown when something is waiting. */
export default function B2BApprovals({ compact = false }: { compact?: boolean }) {
  const [s, setS] = useState<B2BState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<B2BResult | null>(null);

  useEffect(() => {
    let live = true;
    const tick = () => fetch("/api/b2b", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (live && j.state) setS(j.state); }).catch(() => {});
    tick();
    const id = setInterval(tick, 3000);
    return () => { live = false; clearInterval(id); };
  }, []);

  const go = async (d: Doc, fn: (d: Doc) => Promise<B2BResult>) => {
    setBusy(d.id); setMsg(null);
    const r = await fn(d);
    if (r.state) setS(r.state);
    setMsg(r); setBusy(null);
  };

  const name = (id: string) => s?.parties.find((p) => p.id === id)?.name ?? id;
  const waiting = s?.docs.filter((d) => d.status === "needs-approval") ?? [];
  if (compact && !waiting.length && !msg) return null;

  return (
    <section className={compact ? "rounded-xl border-2 border-amber p-4" : ""} aria-live="polite">
      <h2 className="font-display text-xl font-extrabold">{compact ? "Payments waiting for Face ID" : "B2B payment approvals (Zhen LLC)"}</h2>
      {!compact && <p className="mt-1 text-sm text-mute">Vendor payments over $10,000 wait here. Any one registered approver releases one with Face ID; anyone can deny. The payment guard checks it again after approval (bank on file, no duplicate, verified amount, cash above the reserve and obligations, $50,000 cap), and a stale recommendation is rejected. Agents can&apos;t approve: a PIN is not enough.</p>}
      {msg && <p className={`pop mt-2 font-semibold ${msg.ok ? "text-green" : "text-magenta"}`}>{msg.text}</p>}
      {waiting.length ? (
        <ul className="mt-3 space-y-3">
          {waiting.map((d) => (
            <li key={d.id} className="rounded-lg border border-rule bg-panel p-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <b className="font-display text-lg">Pay {usd(d.proposedAmount ?? d.amount)} to {name(d.party)}</b>
                <span className="rounded-full bg-amber px-2 py-0.5 text-xs font-bold text-ink">needs approval</span>
                <span className="text-sm text-mute">{d.number}{d.ref ? ` · ${d.ref}` : ""}{d.bank ? ` · to ${d.bank}` : ""}</span>
              </div>
              {d.note && <p className="mt-1 text-sm">Paymaster: &ldquo;{d.note}&rdquo;</p>}
              <div className="mt-3 grid grid-cols-2 gap-2 sm:max-w-md">
                <button disabled={busy === d.id} onClick={() => go(d, approveB2B)} className="min-h-12 rounded-lg bg-green font-bold text-white disabled:opacity-50">{busy === d.id ? "Checking…" : "Approve with Face ID"}</button>
                <button disabled={busy === d.id} onClick={() => go(d, denyB2B)} className="min-h-12 rounded-lg border border-magenta font-bold text-magenta disabled:opacity-50">Deny</button>
              </div>
            </li>
          ))}
        </ul>
      ) : !compact && <p className="mt-3 text-sm text-mute">Nothing waiting. On Payments B2B, Reset then Run the agents: Paymaster sends the $12,400 Acme invoice here.</p>}
    </section>
  );
}
