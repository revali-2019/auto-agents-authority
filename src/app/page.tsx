import Link from "next/link";
import Approvals from "./components/Approvals";
import B2BApprovals from "./components/B2BApprovals";
import CoderFleet from "./components/CoderFleet";
import { Band } from "./components/Nav";

const CASES = [
  { href: "/trading", title: "Trading", tag: "Alpaca paper · BTC / ETH",
    what: "Agents trade a paper crypto account. Atlas rebalances, Scout follows momentum, Trimmer cuts concentration, RedTeam attacks the guard.",
    rules: ["Up to $1,000: automatic", "$1,000–$5,000: Face ID", "Over $5,000: never", "Only BTC/USD, ETH/USD; no shorting"] },
  { href: "/payments", title: "Payments B2B", tag: "Zhen LLC · simulated money",
    what: "Paymaster decides when to pay vendors, Collector how to receive from clients, Sentinel holds fraud. 13 real-world scenarios, resettable.",
    rules: ["Approved vendor, bank on file", "No duplicates; cash available", "Over $10,000: Face ID", "Over $50,000: never"] },
  { href: "/approve", title: "Approvals", tag: "Face ID · 1 of 4 approvers",
    what: "Anything over the limits waits for a person. Any one of four approvers releases it with Face ID on their phone; anyone can deny.",
    rules: ["Trades and B2B payments", "Guard re-checks after approval", "Agents can't approve", "Requests expire"] },
  { href: "/agents", title: "Agent history", tag: "every decision logged",
    what: "Every agent run: what it proposed, why, and what the guard did. Give Atlas on Coder a task and watch it answer.",
    rules: ["Proposal + reason", "Guard rule that fired", "Workflow run id", "MongoDB ledger"] },
];
const FLOW = ["Agent proposes", "Guard (plain code)", "Face ID if over limit", "Broker / payment", "Logged"];

export const metadata = { title: "Auto Agents Authority" };

export default function Home() {
  return (
    <div className="min-h-screen">
      <Band title="Auto Agents Authority" sub="Agents that act on money by themselves, inside limits enforced in code. The model may propose; plain code decides; a person approves anything big; every decision is logged." />
      <main className="mx-auto max-w-[1400px] space-y-8 px-4 py-6 sm:px-8">
        <ol className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          {FLOW.map((f, i) => (
            <li key={f} className="flex items-center gap-2">
              <span className={`rounded-full px-3 py-1 ${i === 1 ? "bg-navy text-white" : i === 2 ? "bg-amber text-ink" : "bg-panel"}`}>{f}</span>
              {i < FLOW.length - 1 && <span className="text-mute" aria-hidden>→</span>}
            </li>
          ))}
        </ol>

        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {CASES.map((c) => (
            <Link key={c.href} href={c.href} className="group flex flex-col rounded-xl border border-rule bg-panel p-4 hover:border-navy">
              <span className="text-xs font-bold text-mute">{c.tag}</span>
              <h2 className="mt-1 font-display text-2xl font-extrabold group-hover:underline">{c.title} →</h2>
              <p className="mt-2 text-sm">{c.what}</p>
              <ul className="mt-3 space-y-1 text-xs text-mute">{c.rules.map((r) => <li key={r}>· {r}</li>)}</ul>
            </Link>
          ))}
        </section>

        <section className="space-y-3">
          <h2 className="font-display text-2xl font-extrabold">Waiting for a person</h2>
          <p className="text-sm text-mute">Trades over $1,000 and B2B payments over $10,000 appear here. Approve with Face ID on a registered phone, or deny.</p>
          <div className="grid gap-4 lg:grid-cols-2">
            <Approvals compact />
            <B2BApprovals compact />
          </div>
          <p className="text-sm"><Link href="/approve" className="font-semibold underline">All approvals and approvers →</Link></p>
        </section>

        <CoderFleet />
      </main>
    </div>
  );
}
