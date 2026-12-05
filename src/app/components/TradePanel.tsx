"use client";
import { useCallback, useEffect, useState } from "react";

type Pos = { symbol: string; qty: number; value: number; unrealizedPL: number; price: number };
type Acct = { ok: boolean; reason?: string; cash: number; equity: number; dayPL: number; positions: Pos[] };
type Entry = { at: string; symbol: string; side: string; notional: number; decision: string; rule?: string; reason?: string; status?: string };

const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const PIN_KEY = "aaa-trade-pin";

export default function TradePanel() {
  const [acct, setAcct] = useState<Acct | null>(null);
  const [log, setLog] = useState<Entry[]>([]);
  const [symbol, setSymbol] = useState("BTC/USD");
  const [amount, setAmount] = useState("25");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "good" | "bad"; text: string } | null>(null);

  const refresh = useCallback(async () => {
    const [a, o] = await Promise.all([
      fetch("/api/account").then((r) => r.json()).catch(() => null),
      fetch("/api/orders").then((r) => r.json()).catch(() => null),
    ]);
    setAcct(a);
    setLog(o?.orders ?? []);
  }, []);

  useEffect(() => {
    // Load once on mount; state is set when the fetches resolve, not synchronously in the effect.
    let live = true;
    Promise.all([
      fetch("/api/account").then((r) => r.json()).catch(() => null),
      fetch("/api/orders").then((r) => r.json()).catch(() => null),
    ]).then(([a, o]) => { if (live) { setAcct(a); setLog(o?.orders ?? []); } });
    return () => { live = false; };
  }, []);

  const trade = async (side: "buy" | "sell") => {
    setBusy(true); setMsg(null);
    let usePin = pin;
    try { if (pin) localStorage.setItem(PIN_KEY, pin); else usePin = localStorage.getItem(PIN_KEY) ?? ""; } catch {}
    try {
      const r = await fetch("/api/orders", {
        method: "POST",
        headers: { "content-type": "application/json", "x-trade-pin": usePin },
        body: JSON.stringify({ symbol, side, notional: Number(amount) }),
      });
      const j = await r.json().catch(() => ({}));
      if (j.ok) setMsg({ tone: "good", text: `${side === "buy" ? "Bought" : "Sold"} ${usd(j.order.notional)} of ${j.order.symbol}: ${j.order.status}${j.order.avgPrice ? ` at ${usd(j.order.avgPrice)}` : ""}` });
      else setMsg({ tone: "bad", text: j.decision === "blocked" ? `Blocked by guard (${j.rule}): ${j.reason}` : j.reason ?? `Failed (${r.status})` });
    } catch (e) {
      setMsg({ tone: "bad", text: String(e) });
    }
    setBusy(false);
    refresh();
  };

  return (
    <div className="space-y-6">
      <section className="grid grid-cols-3 gap-3">
        {[["Cash", acct?.cash], ["Equity", acct?.equity], ["Today", acct?.dayPL]].map(([label, v]) => (
          <div key={label as string} className="rounded-xl border border-zinc-200 p-3 dark:border-zinc-700">
            <div className="text-sm text-zinc-500">{label}</div>
            <div className="text-xl font-bold tabular-nums">{typeof v === "number" ? usd(v) : "…"}</div>
          </div>
        ))}
      </section>
      {acct && !acct.ok && <p className="text-sm text-red-600">{acct.reason}</p>}

      <section className="space-y-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-700">
        <h2 className="text-lg font-bold">Place a paper order</h2>
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col text-sm">Asset
            <select id="symbol" value={symbol} onChange={(e) => setSymbol(e.target.value)} className="mt-1 rounded-lg border border-zinc-300 px-3 py-2 text-base dark:border-zinc-600 dark:bg-zinc-900">
              <option>BTC/USD</option><option>ETH/USD</option>
            </select>
          </label>
          <label className="flex flex-col text-sm">Amount ($10–$100)
            <input id="amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="mt-1 w-28 rounded-lg border border-zinc-300 px-3 py-2 text-base dark:border-zinc-600 dark:bg-zinc-900" />
          </label>
          <label className="flex flex-col text-sm">Trade PIN
            <input id="pin" type="password" placeholder="saved" value={pin} onChange={(e) => setPin(e.target.value)} className="mt-1 w-28 rounded-lg border border-zinc-300 px-3 py-2 text-base dark:border-zinc-600 dark:bg-zinc-900" />
          </label>
        </div>
        <div className="flex gap-3">
          <button disabled={busy} onClick={() => trade("buy")} className="rounded-lg bg-emerald-700 px-5 py-3 font-bold text-white disabled:opacity-50">Buy</button>
          <button disabled={busy} onClick={() => trade("sell")} className="rounded-lg bg-zinc-800 px-5 py-3 font-bold text-white disabled:opacity-50 dark:bg-zinc-200 dark:text-zinc-900">Sell</button>
        </div>
        {msg && <p role="status" className={msg.tone === "good" ? "text-emerald-700" : "text-red-600"}>{msg.text}</p>}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-bold">Positions</h2>
        {acct?.positions?.length ? (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-zinc-500"><th>Asset</th><th className="text-right">Qty</th><th className="text-right">Value</th><th className="text-right">P&amp;L</th></tr></thead>
            <tbody>{acct.positions.map((p) => (
              <tr key={p.symbol} className="border-t border-zinc-200 dark:border-zinc-700"><td className="py-1">{p.symbol}</td><td className="text-right tabular-nums">{p.qty.toFixed(6)}</td><td className="text-right tabular-nums">{usd(p.value)}</td><td className="text-right tabular-nums">{usd(p.unrealizedPL)}</td></tr>
            ))}</tbody>
          </table>
        ) : <p className="text-sm text-zinc-500">No positions.</p>}
      </section>

      <section>
        <h2 className="mb-2 text-lg font-bold">Order log (MongoDB)</h2>
        {log.length ? (
          <ul className="space-y-1 text-sm">{log.map((e, i) => (
            <li key={i} className="border-t border-zinc-200 py-1 dark:border-zinc-700">
              <span className="tabular-nums text-zinc-500">{new Date(e.at).toLocaleTimeString()}</span>{" "}
              <b className={e.decision === "allowed" ? "text-emerald-700" : "text-red-600"}>{e.decision}</b>{" "}
              {String(e.side)} {String(e.symbol)} ${String(e.notional)}{e.rule ? ` · rule ${e.rule}` : ""}{e.status ? ` · ${e.status}` : ""}
            </li>
          ))}</ul>
        ) : <p className="text-sm text-zinc-500">Nothing yet.</p>}
      </section>
    </div>
  );
}
