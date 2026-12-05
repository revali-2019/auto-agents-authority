"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { PhoneQR } from "./QR";
import VersionTag from "./VersionTag";

const TABS = [
  { href: "/", label: "Home" },
  { href: "/trading", label: "Trading" },
  { href: "/payments", label: "Payments B2B" },
  { href: "/approve", label: "Approvals" },
  { href: "/agents", label: "Agent history" },
  { href: "/transactions", label: "Transactions" },
];

/** Tabs in the navy band. */
export default function Nav() {
  const path = usePathname();
  return (
    <nav className="mt-4 flex flex-wrap gap-1" aria-label="Sections">
      {TABS.map((t) => {
        const on = t.href === "/" ? path === "/" : path.startsWith(t.href);
        return (
          <Link key={t.href} href={t.href} aria-current={on ? "page" : undefined}
            className={`flex min-h-11 items-center rounded-lg px-4 text-sm font-bold ${on ? "bg-white text-navy" : "text-navy-ink hover:bg-white/10"}`}>
            {t.label}
          </Link>
        );
      })}
      <PhoneQR />
    </nav>
  );
}

/** Navy band for the secondary pages. */
export function Band({ title, sub }: { title: string; sub: string }) {
  return (
    <header className="bg-navy text-white">
      <div className="mx-auto max-w-[1400px] px-4 py-6 sm:px-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">{title}</h1>
          <span className="flex flex-wrap gap-2"><span className="rounded-full bg-white/10 px-3 py-1 text-sm text-navy-ink">Paper money · Alpaca · BTC / ETH</span><VersionTag /></span>
        </div>
        <p className="mt-2 max-w-2xl text-navy-ink">{sub}</p>
        <Nav />
      </div>
    </header>
  );
}
