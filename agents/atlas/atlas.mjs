#!/usr/bin/env node
// Atlas: the trading agent, running in a Coder workspace.
// It asks the app for trade tasks, decides, and proposes ONE order per task.
// It holds no Alpaca or MongoDB keys: every order goes through the app's guard,
// and anything over $1,000 waits for a human's Face ID. Atlas cannot approve.
//
//   APP_URL=https://ea-auto-agents.vercel.app TRADE_PIN=... node agents/atlas/atlas.mjs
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
    headers: { "content-type": "application/json", "x-trade-pin": PIN, "x-agent": `${NAME}@coder`, ...(opts.headers || {}) },
    signal: AbortSignal.timeout(20000),
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}

/** Atlas's rule: do what the task asks if it is specific; otherwise keep BTC and ETH balanced. */
function decide(task, account) {
  const a = task.ask || {};
  if (a.symbol && a.side && a.notional) {
    return { action: a.side, symbol: a.symbol, notional: a.notional, reason: `Asked to ${a.side} $${a.notional} of ${a.symbol}${a.note ? ` (${a.note})` : ""}.` };
  }
  const val = (s) => account.positions?.find((p) => p.symbol === s.replace("/", ""))?.value ?? 0;
  const btc = val("BTC/USD"), eth = val("ETH/USD");
  if ((account.cash ?? 0) < STEP + 10) return { action: "hold", symbol: "BTC/USD", notional: 0, reason: "Not enough cash for a trade." };
  const low = btc <= eth ? "BTC/USD" : "ETH/USD";
  return {
    action: "buy", symbol: low, notional: STEP,
    reason: `BTC is $${btc.toFixed(0)} and ETH is $${eth.toFixed(0)}; buying $${STEP} of ${low} to move toward balance.`,
  };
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
