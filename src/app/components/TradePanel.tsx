"use client";
import { useEffect, useRef, useState } from "react";

// One screen: starting vs current balance, a trade form, the path of the last order
// (request -> guard -> Alpaca -> fill -> MongoDB), positions, and the order log. See design.md.

type Pos = { symbol: string; qty: number; value: number; unrealizedPL: number; price: number };
type Baseline = { equity: number; cash: number; at: string | null };
type Acct = { ok: boolean; reason?: string; cash: number; equity: number; dayPL: number; baseline: Baseline; positions: Pos[] };
type StepName = "request" | "guard" | "broker" | "fill" | "logged";
type Step = { at: string; step: StepName; ok: boolean; note: string };
type Entry = { at: string; symbol: string; side: string; notional: number; decision: string; rule?: string; reason?: string; status?: string; avgPrice?: number | null; steps?: Step[] };

const STATIONS: { key: StepName; label: string }[] = [
  { key: "request", label: "Request" },
  { key: "guard", label: "Guard" },
  { key: "broker", label: "Alpaca" },
  { key: "fill", label: "Fill" },
  { key: "logged", label: "MongoDB" },
];
const PIN_KEY = "aaa-trade-pin";
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "") + usd(Math.abs(n));
const time = (s: string) => new Date(s).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

async function getJson<T>(url: string): Promise<T | null> {
  try { return (await (await fetch(url, { cache: "no-store" })).json()) as T; } catch { return null; }
}

export default function TradePanel() {
  const [acct, setAcct] = useState<Acct | null>(null);
  const [log, setLog] = useState<Entry[]>([]);
  const [symbol, setSymbol] = useState("BTC/USD");
  const [amount, setAmount] = useState("25");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [path, setPath] = useState<{ steps: Step[]; shown: number; title: string } | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const load = () =>
    Promise.all([getJson<Acct>("/api/account"), getJson<{ orders: Entry[] }>("/api/orders")]).then(([a, o]) => {
      if (a) setAcct(a);
      if (o?.orders) setLog(o.orders);
    });

  useEffect(() => {
    let live = true;
    const tick = () => Promise.all([getJson<Acct>("/api/account"), getJson<{ orders: Entry[] }>("/api/orders")]).then(([a, o]) => {
      if (!live) return;
      if (a) setAcct(a);
      if (o?.orders) setLog(o.orders);
    });
    tick();
    const id = setInterval(tick, 5000);
    const pending = timers.current;
    return () => { live = false; clearInterval(id); pending.forEach(clearTimeout); };
  }, []);

  const readPin = () => {
    let p = pin;
    try { if (pin) localStorage.setItem(PIN_KEY, pin); else p = localStorage.getItem(PIN_KEY) ?? ""; } catch {}
    return p;
  };

  // Light up the stations one by one so the audience can follow the order's path.
  const play = (steps: Step[], title: string) => {
    timers.current.forEach(clearTimeout);
    setPath({ steps, shown: 0, title });
    timers.current = steps.map((_, i) => setTimeout(() => setPath((p) => (p ? { ...p, shown: i + 1 } : p)), 350 * (i + 1)));
  };

  const trade = async (side: "buy" | "sell") => {
    setBusy(true); setMsg(null);
    const title = `${side === "buy" ? "Buy" : "Sell"} $${amount} of ${symbol}`;
    setPath({ steps: [], shown: 0, title });
    try {
      const r = await fetch("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json", "x-trade-pin": readPin() },
        body: JSON.stringify({ symbol, side, notional: Number(amount) }),
      });
      const j = await r.json().catch(() => ({}));
      if (j.steps) play(j.steps, title);
      else setPath(null);
      if (j.ok) setMsg({ tone: "good", text: `${side === "buy" ? "Bought" : "Sold"} ${usd(j.order.notional)} of ${j.order.symbol}: ${j.order.status}${j.order.avgPrice ? ` at ${usd(j.order.avgPrice)}` : ""}` });
      else setMsg({ tone: "bad", text: j.decision === "blocked" ? `Blocked by the guard, rule "${j.rule}": ${j.reason}` : j.reason ?? `Failed (${r.status})` });
    } catch (e) {
      setMsg({ tone: "bad", text: String(e) });
      setPath(null);
    }
    setBusy(false);
    load();
  };

  const resetStart = async () => {
    const r = await fetch("/api/baseline", { method: "POST", headers: { "x-trade-pin": readPin() } });
    const j = await r.json().catch(() => ({}));
    setMsg(j.ok ? { tone: "good", text: "Starting balance reset to the current balance." } : { tone: "bad", text: j.reason ?? "Could not reset" });
    load();
  };

  const b = acct?.ok ? acct.baseline : null;
  const change = acct?.ok && b ? acct.equity - b.equity : null;
  const pct = change !== null && b && b.equity ? (change / b.equity) * 100 : null;

  return (
    <div className="min-h-screen">
      {/* Band: who we are + the money, start vs now */}
      <header className="bg-navy text-white">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Auto Agents Authority</h1>
            <span className="rounded-full bg-white/10 px-3 py-1 text-sm text-navy-ink">Paper money · Alpaca · BTC / ETH</span>
          </div>
          <div className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
            <Figure label="Starting balance" value={b ? usd(b.equity) : "…"} sub={b?.at ? `since ${new Date(b.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}` : "first seen"} />
            <Figure label="Balance now" value={acct?.ok ? usd(acct.equity) : "…"} sub="equity, live" />
            <Figure label="Change since start" value={change === null ? "…" : signed(change)} sub={pct === null ? "" : `${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(3)}%`} tone={change === null ? undefined : change >= 0 ? "up" : "down"} />
            <Figure label="Cash" value={acct?.ok ? usd(acct.cash) : "…"} sub={acct?.ok ? `today ${signed(acct.dayPL)}` : ""} />
          </div>
          {acct && !acct.ok && <p className="mt-3 text-sm text-pink-200">{acct.reason}</p>}
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:px-8">
        {/* The path of the last order */}
        <section aria-live="polite">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-xl font-extrabold">What happened to the last order</h2>
            <span className="text-sm text-mute">{path?.title ?? (log[0] ? `${log[0].side} $${log[0].notional} of ${log[0].symbol}, ${time(log[0].at)}` : "No orders yet")}</span>
          </div>
          <PathView steps={path ? path.steps.slice(0, path.shown) : log[0]?.steps ?? []} pending={busy || (path !== null && path.shown < path.steps.length)} />
          {msg && <p role="status" className={`pop mt-3 font-semibold ${msg.tone === "good" ? "text-green" : "text-magenta"}`}>{msg.text}</p>}
        </section>

        <div className="grid gap-8 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          {/* Trade form */}
          <section className="rounded-xl border border-rule bg-panel p-4">
            <h2 className="font-display text-xl font-extrabold">Place a paper order</h2>
            <p className="mt-1 text-sm text-mute">Guard rules now: BTC or ETH only · $10 to $100 · can’t sell more than you hold.</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="col-span-2 text-sm font-semibold">Asset
                <div className="mt-1 grid grid-cols-2 gap-2">
                  {["BTC/USD", "ETH/USD"].map((s) => (
                    <button key={s} type="button" onClick={() => setSymbol(s)} aria-pressed={symbol === s}
                      className={`min-h-11 rounded-lg border px-3 font-bold ${symbol === s ? "border-navy bg-navy text-white" : "border-rule bg-page"}`}>{s}</button>
                  ))}
                </div>
              </div>
              <label className="text-sm font-semibold" htmlFor="amount">Amount ($)
                <input id="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)}
                  className="tnum mt-1 w-full rounded-lg border border-rule bg-page px-3 py-2 text-base" />
              </label>
              <label className="text-sm font-semibold" htmlFor="pin">Trade PIN
                <input id="pin" type="password" placeholder="saved" value={pin} onChange={(e) => setPin(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-rule bg-page px-3 py-2 text-base" />
              </label>
              <div className="col-span-2 flex flex-wrap gap-2">
                {[10, 25, 50, 150].map((v) => (
                  <button key={v} type="button" onClick={() => setAmount(String(v))} className="min-h-11 rounded-lg border border-rule bg-page px-3 text-sm">${v}{v > 100 ? " (over cap)" : ""}</button>
                ))}
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <button disabled={busy} onClick={() => trade("buy")} className="min-h-12 rounded-lg bg-green font-bold text-white disabled:opacity-50">Buy</button>
              <button disabled={busy} onClick={() => trade("sell")} className="min-h-12 rounded-lg bg-ink font-bold text-page disabled:opacity-50">Sell</button>
            </div>
            <button onClick={resetStart} className="mt-3 text-sm text-mute underline">Reset starting balance to now</button>
          </section>

          {/* Positions */}
          <section>
            <h2 className="font-display text-xl font-extrabold">Positions</h2>
            {acct?.positions?.length ? (
              <div className="overflow-x-auto">
                <table className="tnum mt-2 w-full text-sm">
                  <thead><tr className="text-left text-mute"><th className="py-1 font-semibold">Asset</th><th className="text-right font-semibold">Quantity</th><th className="text-right font-semibold">Price</th><th className="text-right font-semibold">Value</th><th className="text-right font-semibold">P&amp;L</th></tr></thead>
                  <tbody>{acct.positions.map((p) => (
                    <tr key={p.symbol} className="border-t border-rule">
                      <td className="py-2 font-semibold">{p.symbol.replace("USD", "")}</td>
                      <td className="text-right">{p.qty.toFixed(6)}</td>
                      <td className="text-right">{usd(p.price)}</td>
                      <td className="text-right">{usd(p.value)}</td>
                      <td className={`text-right ${p.unrealizedPL >= 0 ? "text-green" : "text-magenta"}`}>{signed(p.unrealizedPL)}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            ) : <p className="mt-2 text-sm text-mute">No positions.</p>}
          </section>
        </div>

        {/* Order log */}
        <section>
          <h2 className="font-display text-xl font-extrabold">Order log <span className="text-sm font-normal text-mute">saved in MongoDB · refreshes every 5 s · tap a row for its steps</span></h2>
          {log.length ? (
            <ul className="mt-2">
              {log.map((e, i) => (
                <li key={`${e.at}-${i}`} className="border-t border-rule">
                  <button onClick={() => setOpen(open === i ? null : i)} className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 py-2 text-left text-sm">
                    <span className="tnum whitespace-nowrap text-mute">{time(e.at)}</span>
                    <Chip decision={e.decision} />
                    <span className="font-semibold">{String(e.side)} ${String(e.notional)} {String(e.symbol)}</span>
                    <span className="text-mute">{e.rule ? `rule ${e.rule}` : e.avgPrice ? `at ${usd(e.avgPrice)}` : e.status ?? ""}</span>
                    <Dots steps={e.steps} />
                  </button>
                  {open === i && e.steps && (
                    <ol className="mb-3 ml-2 space-y-1 border-l-2 border-rule pl-4 text-sm">
                      {e.steps.map((s, k) => (
                        <li key={k}><b className={s.ok ? "text-green" : "text-magenta"}>{STATIONS.find((x) => x.key === s.step)?.label}</b> · {s.note} <span className="tnum text-mute">{time(s.at)}</span></li>
                      ))}
                    </ol>
                  )}
                </li>
              ))}
            </ul>
          ) : <p className="mt-2 text-sm text-mute">Nothing yet. Place an order above.</p>}
        </section>
      </main>
    </div>
  );
}

function Figure({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "up" | "down" }) {
  return (
    <div className="min-w-0">
      <div className="text-sm text-navy-ink">{label}</div>
      <div className={`tnum font-display text-2xl font-extrabold sm:text-3xl ${tone === "up" ? "text-emerald-300" : tone === "down" ? "text-pink-300" : ""}`}>{value}</div>
      {sub && <div className="tnum text-sm text-navy-ink">{sub}</div>}
    </div>
  );
}

function Chip({ decision }: { decision: string }) {
  const c = decision === "allowed" ? "bg-green text-white" : "bg-magenta text-white";
  return <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${c}`}>{decision}</span>;
}

/** Five small dots: one per station, coloured by what happened there. */
function Dots({ steps }: { steps?: Step[] }) {
  return (
    <span className="ml-auto flex gap-1" aria-hidden>
      {STATIONS.map((st) => {
        const s = steps?.find((x) => x.step === st.key);
        return <span key={st.key} className={`h-2.5 w-2.5 rounded-full ${!s ? "bg-rule" : s.ok ? "bg-green" : "bg-magenta"}`} />;
      })}
    </span>
  );
}

/** The line into a station: green only when both ends passed, magenta into a stop, grey otherwise. */
function lineColour(s?: Step, prev?: Step) {
  if (s && !s.ok) return "bg-magenta";
  return s?.ok && prev?.ok ? "bg-green" : "bg-rule";
}

/** The order's route as five stations joined by a line; a station lights green (passed) or magenta (stopped). */
function PathView({ steps, pending }: { steps: Step[]; pending: boolean }) {
  const stoppedAt = steps.findIndex((s) => !s.ok && s.step !== "logged");
  return (
    <ol className="grid grid-cols-5 gap-1 sm:gap-3">
      {STATIONS.map((st, i) => {
        const s = steps.find((x) => x.step === st.key);
        const skipped = !s && stoppedAt !== -1 && i > stoppedAt && st.key !== "logged";
        const state = s ? (s.ok ? "ok" : "stop") : skipped ? "skip" : pending ? "wait" : "idle";
        const ring = { ok: "border-green bg-green text-white", stop: "border-magenta bg-magenta text-white", skip: "border-rule bg-page text-mute line-through", wait: "border-navy bg-page text-navy animate-pulse", idle: "border-rule bg-page text-mute" }[state];
        return (
          <li key={st.key} className="relative min-w-0">
            {i > 0 && <span className={`absolute right-1/2 top-5 h-1 w-full ${lineColour(s, steps.find((x) => x.step === STATIONS[i - 1].key))}`} aria-hidden />}
            <div className={`relative z-10 mx-auto flex h-10 w-10 items-center justify-center rounded-full border-2 font-bold ${ring} ${s ? "pop" : ""}`}>{state === "ok" ? "✓" : state === "stop" ? "✕" : i + 1}</div>
            <div className="mt-2 text-center font-display text-sm font-bold sm:text-base">{st.label}</div>
            <div className="mt-1 hidden text-center text-xs text-mute sm:block">{s ? s.note : state === "skip" ? "not reached" : ""}</div>
          </li>
        );
      })}
    </ol>
  );
}
