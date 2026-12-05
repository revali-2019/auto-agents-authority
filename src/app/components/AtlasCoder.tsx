"use client";
import { useEffect, useState } from "react";

const PIN_KEY = "aaa-trade-pin";
type Task = {
  _id: string; status: "open" | "claimed" | "answered" | "done" | "expired"; createdAt: string; claimedBy?: string; runId?: string;
  ask: { symbol?: string; side?: string; notional?: number; note?: string };
  proposal?: { action: string; symbol: string; notional: number; reason: string };
  result?: { decision?: string; rule?: string; reason?: string; order?: { status?: string; avgPrice?: number | null } };
};
const STATUS: Record<Task["status"], string> = {
  open: "waiting for Atlas on Coder",
  claimed: "Atlas is deciding",
  answered: "guard is deciding",
  done: "done",
  expired: "expired (Atlas did not answer)",
};
const OUT: Record<string, string> = {
  allowed: "text-green", hold: "text-mute", blocked: "text-magenta", "needs-approval": "text-amber", "broker-rejected": "text-magenta", expired: "text-mute",
};

/** Atlas runs in a Coder workspace. Give it a task; a Vercel Workflow run waits for its answer; the guard decides. */
export default function AtlasCoder() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    const tick = () => fetch("/api/atlas/tasks", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (live) setTasks(j?.tasks ?? []); }).catch(() => {});
    tick();
    const id = setInterval(tick, 3000);
    return () => { live = false; clearInterval(id); };
  }, []);

  const give = async (ask: Task["ask"]) => {
    setBusy(true); setMsg("");
    let p = pin;
    try { if (p) localStorage.setItem(PIN_KEY, p); else p = localStorage.getItem(PIN_KEY) ?? ""; } catch {}
    const j = await fetch("/api/atlas/tasks", { method: "POST", headers: { "content-type": "application/json", "x-trade-pin": p }, body: JSON.stringify({ ask }) })
      .then((r) => r.json()).catch(() => ({ ok: false, reason: "network error" }));
    setMsg(j.ok ? `Task ${j.taskId} sent. Workflow run ${String(j.runId).slice(0, 14)}… is waiting for Atlas.` : j.reason ?? "failed");
    setBusy(false);
  };

  return (
    <section className="rounded-xl border-2 border-navy p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-xl font-extrabold">Atlas on Coder</h2>
        <span className="text-xs text-mute">agent in a Coder workspace · orchestrated by Vercel Workflow</span>
      </div>
      <p className="mt-1 text-sm text-mute">Atlas runs in our Coder workspace and places the trades. It picks up a task, proposes one order, and the guard decides. Over $1,000 waits for an approver&apos;s Face ID. Atlas holds no broker keys and can&apos;t approve.</p>
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <label className="text-sm font-semibold">Trade PIN
          <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="saved" className="mt-1 block w-28 rounded-lg border border-rule bg-page px-3 py-2 text-base" />
        </label>
        <button disabled={busy} onClick={() => give({})} className="min-h-11 rounded-lg bg-navy px-4 font-bold text-white disabled:opacity-50">Rebalance ($50)</button>
        <button disabled={busy} onClick={() => give({ symbol: "BTC/USD", side: "buy", notional: 1500, note: "big order: needs Face ID" })} className="min-h-11 rounded-lg bg-panel px-4 font-bold text-ink disabled:opacity-50">Buy $1,500 BTC (Face ID)</button>
        <button disabled={busy} onClick={() => give({ symbol: "BTC/USD", side: "buy", notional: 6000, note: "over the hard cap" })} className="min-h-11 rounded-lg bg-panel px-4 font-bold text-ink disabled:opacity-50">Buy $6,000 (blocked)</button>
      </div>
      {msg && <p className="mt-2 text-sm font-semibold">{msg}</p>}
      <ul className="mt-4 space-y-2">
        {tasks.length === 0 && <li className="text-sm text-mute">No tasks yet.</li>}
        {tasks.map((t) => {
          const d = t.result?.decision;
          return (
            <li key={t._id} className="rounded-lg border border-rule bg-page p-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="tnum text-xs text-mute">{new Date(t.createdAt).toLocaleTimeString()}</span>
                <span className="font-semibold">{t.ask.notional ? `${t.ask.side} $${t.ask.notional} ${t.ask.symbol}` : "rebalance"}</span>
                <span className="text-mute">{STATUS[t.status]}</span>
                {d && <span className={`font-bold ${OUT[d] ?? ""}`}>{d}{t.result?.rule ? ` (${t.result.rule})` : ""}</span>}
              </div>
              {t.proposal && <p className="mt-1">Atlas: <span className="font-semibold">{t.proposal.action}{t.proposal.action !== "hold" ? ` $${t.proposal.notional} ${t.proposal.symbol}` : ""}</span> <span className="text-mute">&ldquo;{t.proposal.reason}&rdquo;</span></p>}
              {d === "needs-approval" && <p className="mt-1 text-amber">Waiting for Face ID: open the <a className="underline" href="/approve">Approvals</a> tab.</p>}
              {t.runId && <p className="mt-1 font-mono text-xs text-mute">workflow run {t.runId}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
