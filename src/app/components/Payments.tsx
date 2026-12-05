"use client";
import { useEffect, useRef, useState } from "react";
import Transactions from "./Transactions";
import B2BApprovals, { approveB2B } from "./B2BApprovals";
import CoderFleet from "./CoderFleet";
import type { B2BState, Doc, Event, Party } from "@/lib/b2b/types";
import { buildTreasuryPlan } from "@/lib/b2b/treasury";

const PIN_KEY = "aaa-trade-pin";
const usd = (n?: number) => (n === undefined ? "" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n % 1 ? 2 : 0 }));

const CHIP: Record<string, string> = {
  paid: "bg-green text-white", applied: "bg-green text-white", sent: "bg-green/15 text-green", open: "bg-panel text-ink", active: "bg-panel text-ink",
  confirmed: "bg-green/15 text-green", received: "bg-panel text-ink", scheduled: "bg-navy/10 text-navy", waiting: "bg-amber/20 text-ink",
  "needs-approval": "bg-amber text-ink", held: "bg-magenta text-white", blocked: "bg-magenta text-white", flagged: "bg-magenta/15 text-magenta",
  "short-paid": "bg-amber/20 text-ink", reminded: "bg-amber/20 text-ink", unapplied: "bg-amber/20 text-ink",
};
const TYPE: Record<Doc["type"], string> = { PO: "PO", DELIVERY: "Delivery", INVOICE: "Invoice", CONTRACT: "Contract", BANK_CHANGE: "Bank change", PAYMENT_IN: "Payment in", PAYMENT_OUT: "Payment out" };
const AGENTS = [
  { name: "Paymaster", side: "Accounts payable", job: "CashPilot prioritizes matched invoices by estimated avoidable loss and liquidity, including early-pay discounts.", cant: "Can't pay a new bank account, breach protected cash or skip the guard." },
  { name: "Collector", side: "Accounts receivable", job: "Decides how to receive: applies payments, opens disputes on short pays, sends reminders, checks invoices against contracts.", cant: "Can't write off or change a client's terms." },
  { name: "Sentinel", side: "Fraud watch", job: "Reads every document for fraud: bank-change emails, duplicates, no PO, urgency, unknown payees.", cant: "Can only flag and hold. Never pays." },
];

function DocRow({ d, onApprove }: { d: Doc; onApprove?: (d: Doc) => void }) {
  return (
    <li className="rounded-lg border border-rule bg-page p-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-xs font-semibold text-mute">{TYPE[d.type]}</span>
        <span className="font-semibold">{d.number}</span>
        {d.amount !== undefined && <span className="tnum">{usd(d.amount)}</span>}
        <span className={`ml-auto rounded-full px-2 py-0.5 text-xs font-bold ${CHIP[d.status] ?? "bg-panel text-ink"}`}>{d.status}</span>
      </div>
      {(d.note || d.text) && <p className="mt-1 text-xs text-mute">{d.note ?? d.text}</p>}
      {d.status === "needs-approval" && onApprove && (
        <button onClick={() => onApprove(d)} className="mt-2 min-h-11 w-full rounded-lg bg-navy font-bold text-white">Approve {usd(d.proposedAmount ?? d.amount)} with Face ID</button>
      )}
    </li>
  );
}

function Column({ title, sub, parties, docs, onApprove }: { title: string; sub: string; parties: Party[]; docs: Doc[]; onApprove: (d: Doc) => void }) {
  return (
    <section className="space-y-3">
      <div>
        <h2 className="font-display text-xl font-extrabold">{title}</h2>
        <p className="text-sm text-mute">{sub}</p>
      </div>
      {parties.map((p) => {
        const mine = docs.filter((d) => d.party === p.id && d.type !== "PAYMENT_OUT");
        if (!mine.length) return null;
        return (
          <div key={p.id} className="rounded-xl border border-rule bg-panel p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <h3 className="font-bold">{p.name}</h3>
              <span className="text-xs text-mute">{p.bank ? `bank on file ${p.bank}` : p.approved ? p.terms : "not approved"}</span>
            </div>
            <ul className="mt-2 space-y-1.5">{mine.map((d) => <DocRow key={d.id} d={d} onApprove={onApprove} />)}</ul>
          </div>
        );
      })}
    </section>
  );
}

export default function Payments() {
  const [s, setS] = useState<B2BState | null>(null);
  const [pin, setPin] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [scenario, setScenario] = useState<"current" | "low-cash" | "payroll">("current");
  const [changed, setChanged] = useState<Record<string, string>>({});
  const prev = useRef<{ resetAt: string; status: Map<string, string> } | null>(null);
  // Save new state and note which documents changed status since the last one ("" = new document). A reset starts fresh.
  const take = (next: B2BState) => {
    const before = prev.current, diff: Record<string, string> = {};
    if (before && before.resetAt === next.resetAt) for (const d of next.docs) { const w = before.status.get(d.id); if (w !== d.status) diff[d.id] = w ?? ""; }
    prev.current = { resetAt: next.resetAt, status: new Map(next.docs.map((d) => [d.id, d.status])) };
    setChanged(diff); setS(next);
  };

  useEffect(() => {
    let live = true;
    const tick = () => fetch("/api/b2b", { cache: "no-store" }).then((r) => r.json()).then((j) => { if (live && j.state) take(j.state); }).catch(() => {});
    tick();
    const id = setInterval(tick, 5000);
    return () => { live = false; clearInterval(id); };
  }, []);

  const act = async (body: Record<string, unknown>, label: string) => {
    setBusy(true); setMsg("");
    let p = pin;
    try { if (p) localStorage.setItem(PIN_KEY, p); else p = localStorage.getItem(PIN_KEY) ?? ""; } catch {}
    const j = await fetch("/api/b2b", { method: "POST", headers: { "content-type": "application/json", "x-trade-pin": p }, body: JSON.stringify(body) })
      .then((r) => r.json()).catch(() => ({ ok: false, reason: "network error" }));
    if (j.state) take(j.state);
    setMsg(j.ok ? `${label}${j.note ? `: ${j.note}` : ""}` : j.reason ?? "failed");
    setBusy(false);
  };
  // Approving a payment needs Face ID from a registered approver (a PIN is not enough: agents hold the PIN).
  const approve = async (d: Doc) => {
    setBusy(true); setMsg("");
    const r = await approveB2B(d);
    if (r.state) take(r.state);
    setMsg(r.text); setBusy(false);
  };

  if (!s) return <p className="text-mute">Loading Zhen LLC…</p>;
  const change = s.cash - s.startCash;
  const count = (agent: string) => s.events.filter((e) => e.agent === agent).length;
  const ap = s.parties.filter((p) => p.side === "AP"), ar = s.parties.filter((p) => p.side === "AR");
  const outs = s.docs.filter((d) => d.type === "PAYMENT_OUT");
  const events = [...s.events].reverse().slice(0, 60);
  const plan = buildTreasuryPlan(scenario === "current" ? s : { ...s, cash: Math.min(s.cash, 25_000), obligations: scenario === "payroll" ? (s.obligations ?? 0) + 4_000 : s.obligations });

  return (
    <div className="space-y-6">
      <B2BApprovals compact />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)_minmax(0,1fr)]">
        <Column title="← Accounts payable" sub="Vendors we pay: POs, deliveries, invoices, bank details" parties={ap} docs={s.docs.filter((d) => d.side === "AP")} onApprove={approve} />

        <section className="space-y-3 lg:sticky lg:top-4 lg:self-start">
          <div className="rounded-xl bg-navy p-4 text-white">
            <p className="text-sm text-navy-ink">Simulated money · day {s.day}</p>
            <h2 className="font-display text-3xl font-extrabold">{s.company}</h2>
            <p className="tnum mt-2 font-display text-4xl font-extrabold">{usd(s.cash)}</p>
            <p className="tnum text-sm text-navy-ink">started {usd(s.startCash)} · <span className={change >= 0 ? "text-green" : "text-magenta"}>{change >= 0 ? "+" : ""}{usd(change)}</span></p>
            <p className="mt-1 text-xs text-navy-ink">reset {new Date(s.resetAt).toLocaleTimeString()} · {outs.length} payments out</p>
          </div>
          <div className="rounded-xl border border-rule bg-panel p-3">
            <label className="text-sm font-semibold">PIN
              <input type="password" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="saved" className="mt-1 block w-full rounded-lg border border-rule bg-page px-3 py-2 text-base" />
            </label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button disabled={busy} onClick={() => act({ action: "run" }, "Agents ran")} className="col-span-2 min-h-11 rounded-lg bg-navy font-bold text-white disabled:opacity-50">Run the agents</button>
              <button disabled={busy} onClick={() => act({ action: "advance", days: 30 }, "30 days later")} className="min-h-11 rounded-lg bg-page font-bold text-ink disabled:opacity-50">+30 days</button>
              <button disabled={busy} onClick={() => { if (window.confirm("Reset Zhen LLC to the starting balance and scenarios?")) act({ action: "reset" }, "Reset"); }} className="min-h-11 rounded-lg bg-page font-bold text-magenta disabled:opacity-50">Reset balances</button>
            </div>
            {msg && <p className="mt-2 text-sm font-semibold">{msg}</p>}
          </div>
          {AGENTS.map((a) => (
            <div key={a.name} className="rounded-xl border border-rule p-3">
              <div className="flex items-baseline justify-between">
                <h3 className="font-bold">{a.name}</h3>
                <span className="text-xs text-mute">{a.side} · {count(a.name)} actions</span>
              </div>
              <p className="mt-1 text-sm">{a.job}</p>
              <p className="mt-1 text-xs text-mute">{a.cant}</p>
            </div>
          ))}
          <p className="text-xs text-mute">The guard (plain code) has the final word on every payment out: approved vendor, bank on file, no duplicates, reserve and obligations protected, over $10,000 needs a person, over $50,000 never.</p>
        </section>

        <Column title="Accounts receivable →" sub="Clients who pay us: contracts, invoices, incoming payments" parties={ar} docs={s.docs.filter((d) => d.side === "AR")} onApprove={approve} />
      </div>

      <CoderFleet desk="b2b" title="Payment agents on Coder" />

      <Transactions s={s} changed={changed} onApprove={approve} />

      <section className="rounded-xl border border-rule bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-extrabold">CashPilot · Treasury Intelligence</h2>
            <p className="text-sm text-mute">Exact whole-invoice optimization of verified AP terms. Scenario Lab is read-only; savings are synthetic estimates.</p>
          </div>
          <select value={scenario} onChange={e => setScenario(e.target.value as typeof scenario)} className="min-h-11 rounded-lg border border-rule bg-page px-3">
            <option value="current">Current cash</option>
            <option value="low-cash">Liquidity stress · $25k cash</option>
            <option value="payroll">Liquidity stress + $4k payroll</option>
          </select>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
          {[["Protected cash", plan.reserve + plan.obligations], ["Spendable", plan.budget], ["Recommended payments", plan.total], ["Estimated avoided cost", plan.value]].map(([label, value]) => (
            <div className="rounded-lg border border-rule bg-page p-3" key={label}><p className="text-xs font-bold text-mute">{label}</p><p className="tnum text-xl font-bold">{usd(Number(value))}</p></div>
          ))}
        </div>
        <p className="mt-3 text-sm font-semibold">Projected cash after all recommended payments: {usd(plan.cashAfter)}. {plan.supported ? "Independent guard rechecks actual execution." : "Too many candidates or invalid state; no recommendation."}</p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {[{ title: "Selected", rows: plan.selected }, { title: "Deferred", rows: plan.deferred }].map(group => (
            <div className="rounded-lg border border-rule bg-page p-3" key={group.title}>
              <h3 className="font-bold">{group.title}</h3>
              {group.rows.length === 0 && <p className="text-sm text-mute">None</p>}
              {group.rows.map(row => <div className="mt-2 border-t border-rule pt-2 text-sm" key={row.id}><strong>{row.number}</strong> · {usd(row.amount)}<p className="text-mute">{row.reason}; estimated avoidable cost {usd(row.value)}.</p><p className="text-xs text-mute">Evidence: {row.evidence.join(" · ")}</p></div>)}
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-rule p-4">
        <h2 className="font-display text-xl font-extrabold">What the agents did</h2>
        <ul className="mt-3 divide-y divide-rule">
          {events.map((e: Event, i) => (
            <li key={i} className="grid gap-1 py-2 text-sm sm:grid-cols-[5rem_7rem_minmax(0,1fr)_7rem]">
              <span className="tnum text-xs text-mute">day {e.day}</span>
              <span className={`font-bold ${e.agent === "Sentinel" ? "text-magenta" : e.agent === "Guard" ? "text-navy" : ""}`}>{e.agent}</span>
              <span><span className="font-semibold">{e.action}{e.doc ? ` ${e.doc}` : ""}</span>{e.rule ? <span className="text-mute"> [{e.rule}]</span> : null} — {e.reason}</span>
              <span className="tnum text-right">{usd(e.amount)}</span>
              {e.passport && <details className="rounded-lg bg-panel p-2 sm:col-span-4">
                <summary className="cursor-pointer font-bold text-navy">Decision Passport · {e.passport.decision}</summary>
                <p className="mt-1 text-xs">Evidence: {e.passport.evidence.join(" · ")} | Cash at decision: {usd(e.passport.cash)} | Protected: {usd(e.passport.reserve + e.passport.obligations)} | Proposal: {usd(e.passport.proposedAmount)} | Estimated value: {usd(e.passport.estimatedValue)}</p>
                <p className="text-xs text-mute">Recorded {e.at}. Matched synthetic documents; not an authenticated or tamper-proof audit chain.</p>
              </details>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
