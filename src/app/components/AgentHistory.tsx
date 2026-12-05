"use client";
import { useEffect, useState } from "react";

// Every time Atlas was asked: what it proposed, why, and what the guard / approvers did with it.
type Run = {
  at: string; ok: boolean; brain?: "rules" | "claude"; action?: "buy" | "sell" | "hold"; symbol?: string; notional?: number; reason?: string;
  outcome: "held" | "allowed" | "blocked" | "needs-approval" | "broker-rejected" | "error";
  rule?: string; detail?: string; avgPrice?: number | null; ms: number;
  snapshot?: { cash: number; equity: number };
};

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const when = (s: string) => new Date(s).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const OUT: Record<Run["outcome"], { label: string; cls: string }> = {
  allowed: { label: "traded", cls: "bg-green text-white" },
  held: { label: "held", cls: "bg-rule text-ink" },
  blocked: { label: "blocked by guard", cls: "bg-magenta text-white" },
  "needs-approval": { label: "sent for Face ID", cls: "bg-amber text-white" },
  "broker-rejected": { label: "broker refused", cls: "bg-magenta text-white" },
  error: { label: "agent error", cls: "bg-ink text-page" },
};

export default function AgentHistory() {
  const [runs, setRuns] = useState<Run[] | null>(null);

  useEffect(() => {
    let live = true;
    const tick = () => fetch("/api/agent/runs", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (live) setRuns(j?.runs ?? []); }).catch(() => {});
    tick();
    const id = setInterval(tick, 5000);
    return () => { live = false; clearInterval(id); };
  }, []);

  const count = (o: Run["outcome"]) => runs?.filter((r) => r.outcome === o).length ?? 0;
  const tiles: [string, number | string, string][] = [
    ["Runs", runs?.length ?? "…", ""],
    ["Traded", count("allowed"), "text-green"],
    ["Held", count("held"), ""],
    ["Blocked by guard", count("blocked"), "text-magenta"],
    ["Sent for Face ID", count("needs-approval"), "text-amber"],
  ];

  return (
    <div className="space-y-6">
      <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {tiles.map(([label, v, c]) => (
          <div key={label} className="rounded-xl border border-rule p-3">
            <div className="text-sm text-mute">{label}</div>
            <div className={`tnum font-display text-3xl font-extrabold ${c}`}>{v}</div>
          </div>
        ))}
      </section>

      <section>
        <h2 className="font-display text-xl font-extrabold">Atlas&apos;s runs <span className="text-sm font-normal text-mute">newest first · last 50 · saved in MongoDB</span></h2>
        {runs === null ? <p className="mt-2 text-sm text-mute">Loading…</p> : runs.length === 0 ? (
          <p className="mt-2 text-sm text-mute">No runs yet. On the Trading tab, press “Ask Atlas to trade”.</p>
        ) : (
          <ol className="mt-3 space-y-3">
            {runs.map((r, i) => (
              <li key={r.at + i} className="grid gap-x-6 gap-y-1 rounded-xl border border-rule p-4 lg:grid-cols-[14rem_minmax(0,1fr)_12rem]">
                <div>
                  <div className="tnum text-sm text-mute">{when(r.at)}</div>
                  <div className="font-display text-lg font-extrabold uppercase">
                    {r.action ? `${r.action}${r.action !== "hold" && r.notional ? ` ${usd(r.notional)}` : ""}` : "—"} <span className="normal-case">{r.action && r.action !== "hold" ? r.symbol : ""}</span>
                  </div>
                </div>
                <div className="min-w-0">
                  {r.reason ? <p>&ldquo;{r.reason}&rdquo;</p> : <p className="text-mute">{r.detail}</p>}
                  {r.rule && <p className="mt-1 text-sm text-mute">Rule: {r.rule}{r.detail ? ` · ${r.detail}` : ""}</p>}
                </div>
                <div className="flex flex-wrap items-start gap-2 lg:flex-col lg:items-end">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${OUT[r.outcome].cls}`}>{OUT[r.outcome].label}</span>
                  <span className="tnum text-sm text-mute">{r.avgPrice ? `at ${usd(r.avgPrice)} · ` : ""}{(r.ms / 1000).toFixed(1)} s</span>
                  {r.snapshot && <span className="tnum text-xs text-mute">equity then {usd(r.snapshot.equity)}</span>}
                  {r.brain && <span className="text-xs text-mute">brain: {r.brain === "claude" ? "Claude" : "built-in rules"}</span>}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
