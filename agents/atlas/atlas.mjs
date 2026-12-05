#!/usr/bin/env node
// Atlas: the trading agent, running in a Coder workspace.
// It asks the app for trade tasks, decides, and proposes ONE order per task.
// It holds no Alpaca or MongoDB keys: every order goes through the app's guard,
// and anything over $1,000 waits for a human's Face ID. Atlas cannot approve.
//
//   APP_URL=https://ea-auto-agents.vercel.app TRADE_PIN=... node agents/atlas/atlas.mjs
import { hostname } from "node:os";
// Who am I and where: shown on the app's "Agents on Coder" panel. Coder sets CODER=true in every workspace.
const WHERE = { "x-agent-runtime": process.env.CODER ? "coder" : "local", "x-agent-workspace": process.env.CODER_WORKSPACE_NAME || "", "x-agent-host": hostname() };
const APP = (process.env.APP_URL || "https://ea-auto-agents.vercel.app").replace(/\/$/, "");
const PIN = process.env.TRADE_PIN || "";
const NAME = process.env.AGENT_NAME || "Atlas";
const EVERY = Math.max(2, Number(process.env.POLL_SEC || 3)) * 1000;
const STEP = 50; // dollars per rebalancing trade

if (!PIN) { console.error("Set TRADE_PIN (the app's trade PIN)."); process.exit(1); }

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
async function api(path, opts = {}) {
  const res = await fetch(APP + path, {
    ...opts,
    headers: { "content-type": "application/json", "x-trade-pin": PIN, "x-agent": `${NAME}@coder`, ...WHERE, ...(opts.headers || {}) },
    signal: AbortSignal.timeout(20000),
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}

// Atlas's business logic (same rules as the in-app Atlas, src/lib/rules.ts; spec in AGENTS.md):
// 1. A specific task (symbol + side + amount) is done as asked; the guard still decides.
// 2. Otherwise keep about $TARGET in each of BTC and ETH: top up the coin furthest below target by up to $STEP.
// 3. Otherwise take up to $STEP/2 of profit on a coin that is up more than $TAKE_PROFIT.
// 4. Otherwise hold.
const TARGET = 300, TAKE_PROFIT = 5;
const round = (n) => Math.round(n * 100) / 100;
function decide(task, account) {
  const a = task.ask || {};
  if (a.symbol && a.side && a.notional) {
    return { action: a.side, symbol: a.symbol, notional: a.notional, reason: `Asked to ${a.side} $${a.notional} of ${a.symbol}${a.note ? ` (${a.note})` : ""}.` };
  }
  const coins = ["BTC/USD", "ETH/USD"].map((symbol) => {
    const p = account.positions?.find((x) => x.symbol === symbol.replace("/", ""));
    return { symbol, value: p?.value ?? 0, pl: p?.unrealizedPL ?? 0 };
  });
  const cash = account.cash ?? 0;
  const low = [...coins].sort((x, y) => x.value - y.value)[0];
  const gap = TARGET - low.value;
  if (gap >= 10 && cash >= 10) {
    const amt = round(Math.min(gap, STEP, cash));
    if (amt >= 10) return { action: "buy", symbol: low.symbol, notional: amt, reason: `${low.symbol.slice(0, 3)} is $${gap.toFixed(0)} below its $${TARGET} target, so I'm topping it up by $${amt}.` };
  }
  const up = [...coins].sort((x, y) => y.pl - x.pl)[0];
  if (up.pl > TAKE_PROFIT && up.value >= 30) {
    const amt = round(Math.min(STEP / 2, up.value - 10));
    return { action: "sell", symbol: up.symbol, notional: amt, reason: `${up.symbol.slice(0, 3)} is up $${up.pl.toFixed(2)}, so I'm taking $${amt} of profit.` };
  }
  return { action: "hold", symbol: "BTC/USD", notional: 0, reason: `Both coins are near the $${TARGET} target and nothing is up enough to sell, so I'm holding.` };
}

async function tick() {
  const n = await api("/api/atlas/next");
  if (n.status === 401) { log("PIN rejected by the app; stopping."); process.exit(1); }
  if (!n.task) return;
  const t = n.task;
  log(`task ${t._id} claimed`, JSON.stringify(t.ask || {}));
  const account = await api("/api/account", { headers: { "x-trade-pin": "" } });
  const p = { ...decide(t, account), agent: NAME };
  log(`proposing: ${p.action} ${p.action === "hold" ? "" : `$${p.notional} ${p.symbol}`} - ${p.reason}`);
  const r = await api(`/api/atlas/tasks/${t._id}/answer`, { method: "POST", body: JSON.stringify(p) });
  log(r.ok ? `sent; workflow run ${r.runId} takes it through the guard` : `not accepted: ${r.reason}`);
}

log(`${NAME} on Coder -> ${APP}. Waiting for trade tasks every ${EVERY / 1000}s. Ctrl-C to stop.`);
for (;;) {
  try { await tick(); } catch (e) { log("error:", e.message); }
  await new Promise((r) => setTimeout(r, EVERY));
}
