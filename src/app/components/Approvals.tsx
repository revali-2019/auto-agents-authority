"use client";
import { useEffect, useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";

// Big orders waiting for Face ID. Any 1 registered approver can release one; anyone can deny.
type Order = { symbol: string; side: string; notional: number };
export type Approval = {
  _id: string; order: Order; actor: "human" | "agent"; agentReason?: string;
  status: "pending" | "approving" | "executed" | "failed" | "denied" | "expired";
  createdAt: string; expiresAt: string; approvedBy?: string; deniedBy?: string;
  result?: { decision?: string; rule?: string; reason?: string; order?: { avgPrice?: number | null; status?: string } };
};
export type StepLike = { at: string; step: string; ok: boolean; note: string; wait?: boolean };

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const time = (s: string) => new Date(s).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const STATUS: Record<Approval["status"], { label: string; cls: string }> = {
  pending: { label: "waiting for Face ID", cls: "bg-amber text-white" },
  approving: { label: "approving…", cls: "bg-amber text-white" },
  executed: { label: "approved · executed", cls: "bg-green text-white" },
  failed: { label: "approved · then blocked", cls: "bg-magenta text-white" },
  denied: { label: "denied", cls: "bg-magenta text-white" },
  expired: { label: "expired", cls: "bg-rule text-mute" },
};

export default function Approvals({ compact = false, onResult }: { compact?: boolean; onResult?: (steps: StepLike[] | undefined, title: string) => void }) {
  const [list, setList] = useState<Approval[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: "good" | "bad"; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    const tick = () => fetch("/api/approvals", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (live && j?.approvals) setList(j.approvals); }).catch(() => {});
    tick();
    const id = setInterval(tick, 3000);
    return () => { live = false; clearInterval(id); };
  }, []);

  const refresh = () => fetch("/api/approvals", { cache: "no-store" }).then((r) => r.json()).then((j) => j?.approvals && setList(j.approvals)).catch(() => {});

  const approve = async (a: Approval) => {
    setBusy(a._id); setMsg(null);
    const title = `Approval: ${a.order.side} ${usd(a.order.notional)} of ${a.order.symbol}`;
    try {
      const o = await (await fetch(`/api/approvals/${a._id}/options`, { method: "POST" })).json();
      if (!o.ok) throw new Error(o.reason);
      const response = await startAuthentication({ optionsJSON: o.options });
      const v = await (await fetch(`/api/approvals/${a._id}/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ flowId: o.flowId, response }) })).json();
      onResult?.(v.steps, title);
      if (v.ok) setMsg({ tone: "good", text: `Approved by ${v.approvedBy}. Order ${v.order?.status}${v.order?.avgPrice ? ` at ${usd(v.order.avgPrice)}` : ""}.` });
      else setMsg({ tone: "bad", text: v.approvedBy ? `Approved by ${v.approvedBy}, but the guard then blocked it: ${v.reason}` : v.reason ?? "Approval failed" });
    } catch (e) {
      const err = e as Error;
      setMsg({ tone: "bad", text: err.name === "NotAllowedError" ? "Face ID cancelled." : err.message });
    }
    setBusy(null);
    refresh();
  };

  const deny = async (a: Approval) => {
    setBusy(a._id);
    const j = await (await fetch(`/api/approvals/${a._id}/deny`, { method: "POST" })).json().catch(() => ({}));
    setMsg(j.ok ? { tone: "good", text: "Denied. The order will not be placed." } : { tone: "bad", text: j.reason ?? "Could not deny" });
    setBusy(null);
    refresh();
  };

  const pending = list.filter((a) => a.status === "pending");
  const shown = compact ? pending : list;
  if (compact && !pending.length && !msg) return null;

  return (
    <section className={compact ? "rounded-xl border-2 border-amber p-4" : ""} aria-live="polite">
      <h2 className="font-display text-xl font-extrabold">{compact ? "Waiting for Face ID" : "Approval requests"}</h2>
      {!compact && <p className="mt-1 text-sm text-mute">Orders over $1,000 wait here. Any one registered approver can release one with Face ID; anyone can deny. Requests expire after 15 minutes.</p>}
      {msg && <p className={`pop mt-2 font-semibold ${msg.tone === "good" ? "text-green" : "text-magenta"}`}>{msg.text}</p>}
      {shown.length ? (
        <ul className="mt-3 space-y-3">
          {shown.map((a) => (
            <li key={a._id} className="rounded-lg border border-rule bg-panel p-3">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <b className="font-display text-lg">{a.order.side} {usd(a.order.notional)} {a.order.symbol}</b>
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${STATUS[a.status].cls}`}>{STATUS[a.status].label}</span>
                <span className="text-sm text-mute">asked by {a.actor === "agent" ? "Atlas (agent)" : "a person"} at {time(a.createdAt)}</span>
              </div>
              {a.agentReason && <p className="mt-1 text-sm">Atlas&apos;s reason: &ldquo;{a.agentReason}&rdquo;</p>}
              {a.approvedBy && <p className="mt-1 text-sm text-mute">Approved by {a.approvedBy}{a.result?.rule ? ` · then blocked by rule ${a.result.rule}` : ""}</p>}
              {a.status === "pending" && (
                <div className="mt-3 grid grid-cols-2 gap-2 sm:max-w-md">
                  <button disabled={busy === a._id} onClick={() => approve(a)} className="min-h-12 rounded-lg bg-green font-bold text-white disabled:opacity-50">{busy === a._id ? "Checking…" : "Approve with Face ID"}</button>
                  <button disabled={busy === a._id} onClick={() => deny(a)} className="min-h-12 rounded-lg border border-magenta font-bold text-magenta disabled:opacity-50">Deny</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : !compact && <p className="mt-3 text-sm text-mute">No requests yet. Try a $1,500 order on the Trading tab.</p>}
      {compact && <p className="mt-2 text-sm text-mute">Approvers can also open <a className="underline" href="/approve">/approve</a> on their phone.</p>}
    </section>
  );
}
