"use client";
// "Agents on Coder": every agent process that checked in from a Coder workspace, live or not, and what it last did.
import { useEffect, useState } from "react";

type Agent = { _id: string; desk: "trading" | "b2b"; role: string; runtime: string; workspace?: string; host?: string; lastSeen: string; lastAction?: string; lastDecision?: string; actions: number };
const LIVE_MS = 90_000;
const ago = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))}s ago` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min ago` : `${Math.round(ms / 3_600_000)} h ago`);
const TONE: Record<string, string> = { allowed: "text-green", blocked: "text-magenta", "needs-approval": "text-amber", "pending-approval": "text-amber", cooldown: "text-mute" };

export default function CoderFleet({ desk, title }: { desk?: "trading" | "b2b"; title?: string }) {
  const [list, setList] = useState<Agent[] | null>(null);
  const [now, setNow] = useState(0);

  useEffect(() => {
    let live = true;
    const tick = () => fetch("/api/fleet", { cache: "no-store" }).then((r) => r.json()).then((j) => {
      if (live && j.agents) { setList(j.agents); setNow(new Date(j.now ?? Date.now()).getTime()); }
    }).catch(() => {});
    tick();
    const id = setInterval(tick, 5000);
    return () => { live = false; clearInterval(id); };
  }, []);

  const shown = (list ?? []).filter((a) => !desk || a.desk === desk);
  const liveCount = shown.filter((a) => now - new Date(a.lastSeen).getTime() < LIVE_MS).length;

  return (
    <section className="rounded-xl border-2 border-navy p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-display text-xl font-extrabold">
          <span className="rounded-md bg-ink px-2 py-0.5 font-mono text-sm text-page">coder</span>
          {title ?? "Agents running on Coder"}
        </h2>
        <span className="text-sm font-semibold"><span className={liveCount ? "text-green" : "text-mute"}>● {liveCount} live</span> <span className="text-mute">of {shown.length}</span></span>
      </div>
      <p className="mt-1 text-sm text-mute">Each agent is its own process in a Coder workspace. It holds only the app URL and PIN: no broker or database keys, no way to approve. Everything it proposes goes through the guard.</p>
      {list === null ? <p className="mt-3 text-sm text-mute">Loading…</p> : shown.length === 0 ? (
        <p className="mt-3 text-sm text-mute">No agent has checked in yet. In a Coder workspace: <code className="font-mono">./agents/trading/trading.sh start</code> (or <code className="font-mono">zhen.sh</code>, <code className="font-mono">atlas.sh</code>).</p>
      ) : (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {shown.map((a) => {
            const age = now - new Date(a.lastSeen).getTime();
            const on = age < LIVE_MS;
            return (
              <li key={a._id} className={`rounded-lg border p-3 ${on ? "border-green/40 bg-green/5" : "border-rule bg-panel opacity-70"}`}>
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className={`text-lg leading-none ${on ? "text-green" : "text-mute"}`} aria-hidden>●</span>
                  <b className="font-display text-lg">{a._id}</b>
                  <span className="rounded-full bg-navy/10 px-2 py-0.5 text-xs font-bold text-navy">{a.desk === "trading" ? "Trading" : "Payments B2B"}</span>
                  <span className="ml-auto text-xs text-mute">{on ? "live" : "offline"} · {ago(age)}</span>
                </div>
                <p className="mt-1 text-sm">{a.role}</p>
                <p className="mt-1 font-mono text-xs text-mute">{a.runtime === "coder" ? "coder" : a.runtime}{a.workspace ? ` / ${a.workspace}` : ""}{a.host ? ` / ${a.host}` : ""}</p>
                {a.lastAction && <p className={`mt-1 text-sm font-semibold ${TONE[a.lastDecision ?? ""] ?? ""}`}>{a.lastAction}</p>}
                {a.desk === "trading" && <p className="text-xs text-mute">{a.actions} actions</p>}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
