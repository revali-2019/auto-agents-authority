"use client";
import { useEffect, useRef, useState } from "react";
import { countByStatus, explain, type Check, type CheckGroup, type CheckStatus } from "@/lib/checks";
import { FRAUD_LABEL, HIGH_AT, POSSIBLE_AT, type FraudClass, type ScoredTx, type Summary } from "@/lib/fraud";
import { InvestigationView, RunBadge, SparkIcon, isActive, modelName, useInvestigation, type AgentInfo } from "./Investigation";

// Every order request on record, with the fraud check next to it. The verdict is computed on the server
// (src/lib/fraud.ts, plain code); this screen only shows it. Open a row for every validation it went through
// (src/lib/checks.ts, the same checks the score is made of), and for a flagged one, launch the AI investigation
// agent (Investigation.tsx, src/lib/investigate). See design.md.
type Row = ScoredTx & { recipe?: string }; // recipe: the investigation workflow for a flagged row
type Data = {
  ok: boolean; reason?: string; db?: "ok" | "not configured" | "error"; dbReason?: string;
  sample?: { on: boolean; count: number }; transactions: Row[]; summary: Summary;
};
type Filter = "all" | FraudClass;
type Selected = { tx: Row; checks: Check[] };
type View = "checks" | "agent";

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const when = (s: Date | string) => new Date(s).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const money = (v: unknown) => { const n = typeof v === "string" ? Number(v) : v; return typeof n === "number" && Number.isFinite(n) ? usd(n) : String(v); };

const TONE: Record<FraudClass, { chip: string; bar: string; edge: string; text: string }> = {
  none: { chip: "bg-green text-white", bar: "bg-green", edge: "border-l-transparent", text: "text-green" },
  possible: { chip: "bg-amber text-white", bar: "bg-amber", edge: "border-l-amber", text: "text-amber" },
  high: { chip: "bg-magenta text-white", bar: "bg-magenta", edge: "border-l-magenta", text: "text-magenta" },
};
const DECISION: Record<string, string> = {
  allowed: "bg-green text-white", "pending-approval": "bg-amber text-white", blocked: "bg-magenta text-white", "broker-rejected": "bg-magenta text-white",
};
const CHECK: Record<CheckStatus, { word: string; text: string; bg: string; icon: React.ReactNode }> = {
  pass: { word: "Passed", text: "text-green", bg: "bg-green text-white", icon: <path d="M5 12.5l4.5 4.5L19 7.5" /> },
  fail: { word: "Failed", text: "text-magenta", bg: "bg-magenta text-white", icon: <path d="M6 6l12 12M18 6L6 18" /> },
  flag: { word: "Flagged", text: "text-amber", bg: "bg-amber text-white", icon: <path d="M12 6v7M12 18v.01" /> },
  wait: { word: "Waiting", text: "text-amber", bg: "bg-amber text-white", icon: <path d="M6 12h.01M12 12h.01M18 12h.01" /> },
  skip: { word: "Skipped", text: "text-mute", bg: "bg-rule text-mute", icon: <path d="M7 12h10" /> },
};
const GROUPS: { key: CheckGroup; title: string; note: string }[] = [
  { key: "guard", title: "Guard rules", note: "Checked when the order came in. The guard stops at the first rule that fails." },
  { key: "fraud", title: "Fraud patterns", note: "Judged from the order's size and what came before it." },
  { key: "path", title: "Order path", note: "What happened after the guard: approval, broker, fill." },
];

export default function TransactionHistory() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [sample, setSample] = useState(true);
  const [sel, setSel] = useState<Selected | null>(null);
  const [agent, setAgent] = useState<AgentInfo | null>(null);
  const dlg = useRef<HTMLDialogElement>(null);

  // Which investigator the server runs (Claude, or the demo script without an API key) and its workflows.
  useEffect(() => {
    let live = true;
    fetch("/api/investigate", { cache: "no-store" }).then((r) => r.json())
      .then((j: AgentInfo & { ok?: boolean }) => { if (live && j?.ok) setAgent(j); }).catch(() => {});
    return () => { live = false; };
  }, []);

  useEffect(() => {
    let live = true;
    const tick = () => fetch(`/api/transactions?sample=${sample ? 1 : 0}`, { cache: "no-store" }).then((r) => r.json()).then((j: Data) => {
      if (!live) return;
      if (j?.ok) { setData(j); setFailed(null); } else setFailed(j?.reason ?? "Could not load transactions");
    }).catch(() => { if (live) setFailed("Could not reach the server"); });
    tick();
    const id = setInterval(tick, 5000);
    return () => { live = false; clearInterval(id); };
  }, [sample]);

  // The native <dialog> gives Esc to close, a focus trap and an inert page behind it.
  useEffect(() => {
    const d = dlg.current;
    if (!d) return;
    if (sel && !d.open) d.showModal();
    else if (!sel && d.open) d.close();
  }, [sel]);

  // Same function the server scored with, fed the same earlier rows (the sample rows are scored apart from the real ones).
  const openChecks = (tx: Row) => {
    if (!data) return;
    const i = data.transactions.indexOf(tx);
    setSel({ tx, checks: explain(tx, data.transactions.slice(i + 1).filter((x) => !!x.sample === !!tx.sample)) });
  };

  const s = data?.summary;
  const tiles: [string, Filter, number | string, string][] = [
    ["All", "all", s?.total ?? "…", ""],
    [FRAUD_LABEL.none, "none", s?.none ?? "…", TONE.none.text],
    [FRAUD_LABEL.possible, "possible", s?.possible ?? "…", TONE.possible.text],
    [FRAUD_LABEL.high, "high", s?.high ?? "…", TONE.high.text],
  ];
  const rows = data?.transactions.filter((t) => filter === "all" || t.classification === filter) ?? [];
  const realCount = data ? data.transactions.length - (data.sample?.count ?? 0) : 0;

  return (
    <div className="space-y-6">
      {/* Counts: each tile is also a filter */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label="Filter by fraud check">
        {tiles.map(([label, key, v, c]) => (
          <button key={key} type="button" onClick={() => setFilter(key)} aria-pressed={filter === key}
            className={`min-h-11 rounded-xl border p-3 text-left ${filter === key ? "border-navy bg-panel ring-2 ring-navy" : "border-rule"}`}>
            <div className="text-sm text-mute">{label}</div>
            <div className={`tnum font-display text-3xl font-extrabold ${c}`}>{v}</div>
          </button>
        ))}
      </section>
      {s && s.flaggedAmount > 0 && (
        <p className="tnum text-sm text-mute">Amount in flagged transactions (possible or likely): <b className="text-ink">{usd(s.flaggedAmount)}</b></p>
      )}

      {/* Sample data: made up, never in MongoDB, never traded */}
      <section className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-xl border border-rule bg-panel p-3 text-sm">
        <p className="min-w-0 flex-1 text-mute">
          {sample
            ? <>Showing <b className="text-ink">{data?.sample?.count ?? "…"} sample transactions</b>{data ? <> with <b className="text-ink">{realCount} real</b></> : null}. Sample rows are made up to show every scenario; they carry a <span className="rounded-full border border-rule px-1.5 text-xs font-bold text-ink">Sample</span> tag, aren&apos;t stored and are never traded.</>
            : "Showing only real transactions from the ledger."}
        </p>
        <label className="flex min-h-11 items-center gap-2 font-semibold">
          <input type="checkbox" checked={sample} onChange={(e) => setSample(e.target.checked)} className="h-5 w-5" /> Show sample data
        </label>
      </section>
      {data?.db === "error" && <p role="alert" className="text-sm font-semibold text-magenta">Could not read the real ledger: {data.dbReason}</p>}
      {data?.db === "not configured" && <p className="text-sm text-mute">The database is not set (MONGODB_URI), so there are no real transactions yet.</p>}

      <section>
        <h2 className="font-display text-xl font-extrabold">Transaction history <span className="text-sm font-normal text-mute">newest first · real: last 200 from MongoDB · refreshes every 5 s · open a row for its checks</span></h2>

        {failed ? <p role="alert" className="mt-2 font-semibold text-magenta">{failed}</p>
          : data === null ? <p className="mt-2 text-sm text-mute">Loading…</p>
          : data.transactions.length === 0 ? <p className="mt-2 text-sm text-mute">No transactions yet. Place an order on the Trading tab, or turn on sample data.</p>
          : rows.length === 0 ? <p className="mt-2 text-sm text-mute">No transactions with that verdict.</p>
          : (
            <div className="mt-3 overflow-x-auto rounded-xl border border-rule">
              <table className="w-full min-w-[1040px] text-left text-sm">
                <thead className="bg-panel text-mute">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Time</th>
                    <th className="px-3 py-2 font-semibold">Who</th>
                    <th className="px-3 py-2 font-semibold">Order</th>
                    <th className="px-3 py-2 font-semibold">Outcome</th>
                    <th className="px-3 py-2 font-semibold">Fraud check</th>
                    <th className="px-3 py-2 font-semibold">Why</th>
                    <th className="px-3 py-2 font-semibold"><span className="sr-only">Checks</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id} onClick={() => openChecks(t)} className={`cursor-pointer border-t border-rule border-l-4 align-top hover:bg-panel ${TONE[t.classification].edge}`}>
                      <td className="tnum whitespace-nowrap px-3 py-3 text-mute">{when(t.at)}</td>
                      <td className="px-3 py-3">
                        <div className="font-semibold">{t.actor === "agent" ? "Atlas (agent)" : "Person"}</div>
                        {t.approvedBy && <div className="text-xs text-mute">Face ID: {t.approvedBy}</div>}
                        {t.sample && <span className="mt-1 inline-block rounded-full border border-rule px-1.5 text-xs font-bold text-mute">Sample</span>}
                      </td>
                      <td className="tnum whitespace-nowrap px-3 py-3 font-semibold">{String(t.side)} {money(t.notional)} <span className="font-normal text-mute">{String(t.symbol)}</span></td>
                      <td className="px-3 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${DECISION[t.decision] ?? "bg-rule text-ink"}`}>{t.decision}</span>
                        <div className="tnum mt-1 text-xs text-mute">
                          {t.rule ? `rule ${t.rule}` : t.avgPrice ? `at ${usd(t.avgPrice)}` : t.status ?? t.reason ?? ""}
                          {t.approval === "denied" ? " · denied" : t.approval === "expired" ? " · expired" : ""}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${TONE[t.classification].chip}`}>{FRAUD_LABEL[t.classification]}</span>
                        <div className="mt-2 flex items-center gap-2" aria-label={`score ${t.score} of 100`}>
                          <span className="h-1.5 w-20 overflow-hidden rounded-full bg-rule" aria-hidden><span className={`block h-full ${TONE[t.classification].bar}`} style={{ width: `${t.score}%` }} /></span>
                          <span className="tnum text-xs text-mute">{t.score}/100</span>
                        </div>
                      </td>
                      <td className="max-w-md px-3 py-3">
                        {t.signals.length ? (
                          <ul className="space-y-1">
                            {t.signals.map((g) => <li key={g.id}><span className="tnum font-semibold">+{g.points}</span> {g.why}</li>)}
                          </ul>
                        ) : <span className="text-mute">No warning signs.</span>}
                        {t.agentReason && <p className="mt-1 text-xs text-mute">Atlas&apos;s reason: &ldquo;{t.agentReason}&rdquo;</p>}
                      </td>
                      <td className="px-3 py-3">
                        <button type="button" aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); openChecks(t); }}
                          className="min-h-11 whitespace-nowrap rounded-lg border border-navy px-3 font-bold text-navy dark:border-navy-ink dark:text-navy-ink">View checks</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </section>

      <details className="rounded-xl border border-rule p-4 text-sm">
        <summary className="min-h-6 cursor-pointer font-display text-base font-extrabold">How the verdict is decided</summary>
        <p className="mt-2 text-mute">Plain code, no model. Each warning sign adds points (capped at 100); nothing subtracts. <b className="text-ink">{FRAUD_LABEL.none}</b>: under {POSSIBLE_AT}. <b className="text-ink">{FRAUD_LABEL.possible}</b>: {POSSIBLE_AT} to {HIGH_AT - 1}. <b className="text-ink">{FRAUD_LABEL.high}</b>: {HIGH_AT} or more. A verdict is advice for a person: it does not block or release anything.</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-mute">
          <li>The guard refused something the screen can&apos;t send: an asset outside BTC/ETH (+45), over the $5,000 cap (+55), a malformed request (+40).</li>
          <li>Size: over $1,000 (+20), near the $5,000 cap (+15), or just under the $1,000 Face ID line (+20).</li>
          <li>Pattern: 3 or more other requests in the 2 minutes before (+15, or +30 from 6), 2 or more blocked in the 10 minutes before (+20).</li>
          <li>An approver denied it (+30). Selling more than is held (+25). Refused by the broker (+10).</li>
        </ul>
        <p className="mt-2 text-mute">Not seen here: requests with a wrong trade PIN are rejected before the ledger, so they are not recorded.</p>
      </details>

      {/* Closing it (Close, Esc, a click outside) also stops a running investigation. Full height while the agent shows, so it doesn't jump as steps stream in. */}
      <dialog ref={dlg} aria-labelledby="tx-modal-title" onClose={() => setSel(null)}
        onClick={(e) => { if (e.target === e.currentTarget) dlg.current?.close(); }}
        className="m-auto max-h-[90dvh] w-[min(780px,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-rule bg-page p-0 text-ink shadow-2xl backdrop:bg-black/50 open:flex open:flex-col has-[[data-view=agent]]:h-[90dvh]">
        {sel && <ChecksModal key={sel.tx.id} sel={sel} agent={agent} onClose={() => dlg.current?.close()} />}
      </dialog>
    </div>
  );
}

/** A round icon per status. The word next to it says the same thing, so colour and shape are never the only signal. */
function StatusIcon({ status }: { status: CheckStatus }) {
  return (
    <span aria-hidden className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${CHECK[status].bg}`}>
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">{CHECK[status].icon}</svg>
    </span>
  );
}

function Tab({ v, view, onSelect, children }: { v: View; view: View; onSelect: (v: View) => void; children: React.ReactNode }) {
  const on = view === v;
  return (
    <button type="button" role="tab" id={`tab-${v}`} aria-selected={on} aria-controls="tx-panel" tabIndex={on ? 0 : -1} onClick={() => onSelect(v)}
      className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-3 text-sm font-bold sm:flex-none ${on ? "bg-navy text-white" : "text-mute hover:bg-panel"}`}>
      {children}
    </button>
  );
}

function ChecksModal({ sel, agent, onClose }: { sel: Selected; agent: AgentInfo | null; onClose: () => void }) {
  const { tx, checks } = sel;
  const n = countByStatus(checks);
  const tally = (["pass", "fail", "flag", "wait", "skip"] as CheckStatus[]).filter((k) => n[k]).map((k) => `${n[k]} ${CHECK[k].word.toLowerCase()}`).join(" · ");
  // Possible or likely fraud can go to the investigation agent. It lives as long as this modal: closing stops it.
  const flagged = tx.classification !== "none";
  const recipe = agent?.recipes.find((r) => r.id === tx.recipe);
  const archil = recipe?.runner === "archil"; // this one goes to the teammate's investigator on Archil (recipes.ts)
  const { run, launch, stop } = useInvestigation(tx.id, agent, recipe);
  const [view, setView] = useState<View>("checks");
  const body = useRef<HTMLDivElement>(null);
  const tabs = flagged && run.status !== "idle";

  const show = (v: View) => { setView(v); if (body.current) body.current.scrollTop = 0; };
  const investigate = () => { show("agent"); void launch(); };
  // Arrow keys, Home and End move between the two tabs (the WAI-ARIA tabs pattern).
  const onTabKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const next: View = e.key === "Home" ? "checks" : e.key === "End" ? "agent" : view === "checks" ? "agent" : "checks";
    show(next);
    e.currentTarget.querySelector<HTMLElement>(`#tab-${next}`)?.focus();
  };

  return (
    <>
      <header className="shrink-0 border-b border-rule bg-panel p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="tx-modal-title" className="font-display text-xl font-extrabold">{view === "agent" ? "AI fraud investigation" : "Checks for this transaction"}</h2>
            <p className="tnum mt-1 text-sm text-mute">
              <b className="text-ink">{String(tx.side)} {money(tx.notional)} {String(tx.symbol)}</b> · {when(tx.at)} · {tx.actor === "agent" ? "Atlas (agent)" : "Person"}{tx.sample ? " · Sample" : ""}
            </p>
          </div>
          <button type="button" onClick={onClose} className="min-h-11 shrink-0 rounded-lg border border-rule bg-page px-4 font-bold">Close</button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${TONE[tx.classification].chip}`}>{FRAUD_LABEL[tx.classification]}</span>
          <span className="flex items-center gap-2" aria-label={`score ${tx.score} of 100`}>
            <span className="h-1.5 w-24 overflow-hidden rounded-full bg-rule" aria-hidden><span className={`block h-full ${TONE[tx.classification].bar}`} style={{ width: `${tx.score}%` }} /></span>
            <span className="tnum text-sm text-mute">{tx.score}/100</span>
          </span>
          <span className={`text-sm text-mute ${view === "agent" ? "hidden sm:inline" : ""}`}>{checks.length} checks: {tally}</span>
        </div>

        {flagged && !tabs && (
          <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-rule bg-page p-3">
            <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-navy text-white"><SparkIcon className="h-5 w-5" /></span>
            <div className="min-w-0 flex-1 basis-56">
              <p className="font-semibold leading-snug">Fraud or false positive? Let an AI agent investigate.</p>
              <p className="text-xs text-mute">
                {recipe ? `${recipe.title} workflow · ` : ""}
                {archil ? `${modelName(agent?.archil?.model)} on an Archil microVM (teammate's backend) · needs the trade PIN · `
                  : agent?.mode === "claude" ? `${modelName(agent.model)} · needs the trade PIN · ` : agent?.mode === "demo" ? "Demo: scripted, no AI model · " : ""}
                read-only
              </p>
              {archil && agent?.archil && !agent.archil.ready && <p className="text-xs font-semibold text-magenta">Archil isn&apos;t set up on this server (ARCHIL_API_KEY, ARCHIL_DISK, GEMINI_API_KEY).</p>}
            </div>
            <button type="button" onClick={investigate} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-navy px-4 font-bold text-white">
              <SparkIcon className="h-4 w-4" />Investigate with AI agent
            </button>
          </div>
        )}
        {tabs && (
          <div role="tablist" aria-label="What to show" onKeyDown={onTabKey} className="mt-3 flex gap-1 rounded-xl border border-rule bg-page p-1 sm:w-fit">
            <Tab v="checks" view={view} onSelect={show}>Checks <span className={view === "checks" ? "text-white/80" : ""}>{checks.length}</span></Tab>
            <Tab v="agent" view={view} onSelect={show}><SparkIcon className="h-4 w-4" /><span className="whitespace-nowrap">AI <span className="sm:hidden">agent</span><span className="hidden sm:inline">investigation</span></span><RunBadge run={run} /></Tab>
          </div>
        )}
      </header>

      <div ref={body} data-scroll data-view={view} {...(tabs ? { role: "tabpanel", id: "tx-panel", "aria-labelledby": `tab-${view}` } : {})}
        className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-4 sm:p-5">
        {view === "agent" ? <InvestigationView run={run} info={agent} onLaunch={(pin, fresh) => void launch(pin, fresh)} onStop={stop} /> : GROUPS.map((g) => {
          const list = checks.filter((c) => c.group === g.key);
          const ok = list.filter((c) => c.status === "pass").length;
          return (
            <section key={g.key} aria-labelledby={`grp-${g.key}`}>
              <h3 id={`grp-${g.key}`} className="font-display text-lg font-extrabold">{g.title} <span className="text-sm font-normal text-mute">{ok} of {list.length} passed</span></h3>
              <p className="text-sm text-mute">{g.note}</p>
              <ul className="mt-2">
                {list.map((c) => (
                  <li key={c.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 border-t border-rule py-3">
                    <StatusIcon status={c.status} />
                    <div className="min-w-0">
                      <div className="font-semibold">{c.title} <span className="font-mono text-xs font-normal text-mute">{c.id}</span></div>
                      <p className="text-sm text-mute">{c.result}</p>
                    </div>
                    <div className="text-right">
                      <div className={`text-sm font-bold ${CHECK[c.status].text}`}>{CHECK[c.status].word}</div>
                      {c.points ? <div className={`tnum text-xs font-bold ${CHECK[c.status].text}`} title={`adds ${c.points} to the fraud score`}>+{c.points} fraud</div> : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <footer className="shrink-0 border-t border-rule bg-panel px-4 py-3 text-xs text-mute sm:px-5">
        {view === "agent" ? (
          <p>{archil
            ? "Read-only: the investigator on Archil reads the case file and proposes; a code gate can only tighten that; nothing is placed or released."
            : "Read-only: the agent looks things up but can't place, approve, block or change anything; its verdict is advice."}
            {isActive(run.status) ? (archil ? " Closing this window stops waiting for it." : " Closing this window stops it.") : ""}</p>
        ) : (
          <ul className="flex flex-wrap gap-x-4 gap-y-1" aria-label="Legend">
            {(["pass", "fail", "flag", "wait", "skip"] as CheckStatus[]).map((k) => (
              <li key={k} className="flex items-center gap-1.5"><span className={`flex h-4 w-4 items-center justify-center rounded-full ${CHECK[k].bg}`} aria-hidden><svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">{CHECK[k].icon}</svg></span>
                {k === "pass" ? "Passed" : k === "fail" ? "Failed: stopped the order" : k === "flag" ? "Flagged: adds fraud points" : k === "wait" ? "Waiting" : "Skipped: not reached or not applicable"}</li>
            ))}
          </ul>
        )}
      </footer>
    </>
  );
}
