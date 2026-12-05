"use client";
// All money documents of Zhen LLC in one table, coloured by stage. Rows that changed since the last refresh flash with "was → now".
import type { B2BState, Doc, Event } from "@/lib/b2b/types";

export type Stage = "needs-you" | "stuck" | "in-progress" | "new" | "closed";
const STAGE_OF: Record<string, Stage> = {
  "needs-approval": "needs-you",
  held: "stuck", blocked: "stuck", flagged: "stuck", "short-paid": "stuck", unapplied: "stuck",
  scheduled: "in-progress", waiting: "in-progress", reminded: "in-progress",
  received: "new", open: "new", draft: "new",
  paid: "closed", applied: "closed", sent: "closed",
};
export const stageOf = (status: string): Stage => STAGE_OF[status] ?? "new";

const STAGES: { key: Stage; label: string; row: string; chip: string; help: string }[] = [
  { key: "needs-you", label: "Needs you", row: "bg-amber/15", chip: "bg-amber text-ink", help: "a person must approve" },
  { key: "stuck", label: "Stuck", row: "bg-magenta/10", chip: "bg-magenta text-white", help: "held, blocked, disputed or unmatched" },
  { key: "in-progress", label: "In progress", row: "bg-navy/5", chip: "bg-navy text-white", help: "scheduled, waiting or chasing" },
  { key: "new", label: "Received", row: "", chip: "bg-panel text-ink border border-rule", help: "in, not acted on yet" },
  { key: "closed", label: "Closed", row: "bg-green/10", chip: "bg-green text-white", help: "paid, applied or sent" },
];
const STYLE = Object.fromEntries(STAGES.map((s) => [s.key, s])) as Record<Stage, (typeof STAGES)[number]>;
const MONEY: Doc["type"][] = ["INVOICE", "PAYMENT_IN", "PAYMENT_OUT", "BANK_CHANGE"];
const TYPE: Partial<Record<Doc["type"], string>> = { INVOICE: "Invoice", PAYMENT_IN: "Payment in", PAYMENT_OUT: "Payment out", BANK_CHANGE: "Bank change" };
const usd = (n?: number) => (n === undefined ? "—" : n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n % 1 ? 2 : 0 }));

export default function Transactions({ s, changed, onApprove }: { s: B2BState; changed: Record<string, string>; onApprove: (d: Doc) => void }) {
  const name = (id: string) => s.parties.find((p) => p.id === id)?.name ?? id;
  const lastEvent = new Map<string, Event>();
  for (const e of s.events) if (e.doc) lastEvent.set(e.doc, e);
  const order: Stage[] = STAGES.map((x) => x.key);
  const rows = s.docs.filter((d) => MONEY.includes(d.type))
    .map((d) => ({ d, stage: stageOf(d.status), ev: lastEvent.get(d.id) }))
    .sort((a, b) => order.indexOf(a.stage) - order.indexOf(b.stage) || (b.d.amount ?? 0) - (a.d.amount ?? 0));
  const count = (k: Stage) => rows.filter((r) => r.stage === k).length;
  const sum = (k: Stage) => rows.filter((r) => r.stage === k).reduce((t, r) => t + (r.d.amount ?? 0), 0);
  const callouts = rows.filter((r) => r.stage === "needs-you" || r.stage === "stuck");
  const nChanged = Object.keys(changed).length;

  return (
    <section className="rounded-xl border border-rule p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-display text-xl font-extrabold">All transactions</h2>
        <p className="text-xs text-mute">{nChanged ? `${nChanged} changed since last refresh (outlined)` : "refreshes every 5 s; changed rows are outlined"}</p>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
        {STAGES.map((x) => (
          <div key={x.key} className={`rounded-lg p-2 ${x.row || "bg-panel"}`}>
            <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${x.chip}`}>{x.label}</span>
            <p className="tnum mt-1 font-display text-2xl font-extrabold">{count(x.key)}</p>
            <p className="tnum text-xs text-mute">{usd(sum(x.key))} · {x.help}</p>
          </div>
        ))}
      </div>

      {callouts.length > 0 && (
        <div className="mt-3 rounded-lg border-l-4 border-magenta bg-magenta/5 p-3">
          <p className="text-sm font-bold">Needs attention ({callouts.length})</p>
          <ul className="mt-1 space-y-1 text-sm">
            {callouts.map(({ d, stage, ev }) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${STYLE[stage].chip}`}>{d.status}</span>
                <span className="font-semibold">{d.number}</span>
                <span className="tnum">{usd(d.amount)}</span>
                <span className="text-mute">{name(d.party)}: {d.note ?? ev?.reason ?? d.text ?? ""}</span>
                {d.status === "needs-approval" && (
                  <button onClick={() => onApprove(d)} className="ml-auto min-h-9 rounded-lg bg-navy px-3 text-xs font-bold text-white">Approve with Face ID</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-rule text-left text-xs text-mute">
              <th className="py-2 pr-2">Stage</th><th className="pr-2">Document</th><th className="pr-2">Direction</th><th className="pr-2">Party</th>
              <th className="pr-2 text-right">Amount</th><th className="pr-2">Due</th><th className="pr-2">Status</th><th>Last action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ d, stage, ev }) => {
              const was = changed[d.id];
              return (
                <tr key={d.id} className={`border-b border-rule align-top ${STYLE[stage].row} ${was !== undefined ? "outline outline-2 -outline-offset-2 outline-navy" : ""}`}>
                  <td className="py-2 pr-2"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-bold ${STYLE[stage].chip}`}>{STYLE[stage].label}</span></td>
                  <td className="pr-2"><span className="font-semibold">{d.number}</span><br /><span className="text-xs text-mute">{TYPE[d.type]}{d.ref ? ` · ref ${d.ref}` : ""}</span></td>
                  <td className="whitespace-nowrap pr-2">{d.side === "AP" ? "↑ out (we pay)" : "↓ in (we collect)"}</td>
                  <td className="pr-2">{name(d.party)}</td>
                  <td className="tnum pr-2 text-right">{usd(d.amount)}{d.paidAmount !== undefined && d.paidAmount !== d.amount ? <><br /><span className="text-xs text-mute">paid {usd(d.paidAmount)}</span></> : null}</td>
                  <td className="tnum whitespace-nowrap pr-2">{d.dueDay === undefined ? "—" : d.dueDay < s.day ? <span className="font-bold text-magenta">day {d.dueDay} (late)</span> : `day ${d.dueDay}`}</td>
                  <td className="whitespace-nowrap pr-2">{was !== undefined ? <><span className="text-xs text-mute line-through">{was || "new"}</span> → </> : null}<span className="font-semibold">{d.status}</span></td>
                  <td className="text-xs">{ev ? <><span className="font-bold">{ev.agent}</span>{ev.rule ? <span className="text-mute"> [{ev.rule}]</span> : null}: {ev.reason}</> : <span className="text-mute">no action yet</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
