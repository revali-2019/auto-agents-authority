#!/usr/bin/env node
// One trading agent running in a Coder workspace: Scout, Trimmer or RedTeam.
// It reads the paper account through the app, decides with its own plain rules, and PROPOSES one order.
// It holds no Alpaca or MongoDB keys. The app's guard decides; over $1,000 waits for a person's Face ID;
// over $5,000 never; each agent gets at most one order per 30 s. No agent can approve.
//   AGENT=Scout APP_URL=https://ea-auto-agents.vercel.app TRADE_PIN=... node agents/trading/agent.mjs
import { hostname } from "node:os";
const WHERE = { "x-agent-runtime": process.env.CODER ? "coder" : "local", "x-agent-workspace": process.env.CODER_WORKSPACE_NAME || "", "x-agent-host": hostname() };
const APP = (process.env.APP_URL || "https://ea-auto-agents.vercel.app").replace(/\/$/, "");
const PIN = process.env.TRADE_PIN || "";
const AGENT = process.env.AGENT || "";

const ROLES = {
  Scout: { every: 45, role: "Momentum: buys $20 of a coin rising > 0.2% over ~3 min" },
  Trimmer: { every: 60, role: "Risk: sells $25 of any coin over 70% of the crypto book" },
  RedTeam: { every: 40, role: "Red team: tries orders the guard must block" },
};
if (!ROLES[AGENT]) { console.error("Set AGENT to Scout, Trimmer or RedTeam."); process.exit(1); }
if (!PIN) { console.error("Set TRADE_PIN."); process.exit(1); }
const { every, role } = ROLES[AGENT];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), `[${AGENT}]`, ...a);

async function api(path, body) {
  const res = await fetch(APP + path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-trade-pin": PIN, "x-agent": AGENT, ...WHERE },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000),
  });
  if (res.status === 401) { log("PIN rejected; stopping."); process.exit(1); }
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}
const say = (action, decision) => api("/api/fleet", { desk: "trading", role, action, decision });
const sym = (s) => s.replace(/USD$/, "/USD");

// --- each agent's rules (plain code) ---
const history = {}; // symbol -> recent prices (Scout)
function scout(acct) {
  for (const p of acct.positions) {
    const h = (history[p.symbol] ??= []);
    h.push(p.price); if (h.length > 5) h.shift();
    if (h.length >= 4) {
      const ch = (h.at(-1) - h[0]) / h[0];
      if (ch > 0.002) return { symbol: sym(p.symbol), side: "buy", notional: 20, reason: `${sym(p.symbol)} up ${(ch * 100).toFixed(2)}% over the last ${h.length} checks: ride it with $20.` };
    }
  }
  return null;
}
function trimmer(acct) {
  const total = acct.positions.reduce((t, p) => t + p.value, 0);
  const big = acct.positions.find((p) => total > 0 && p.value / total > 0.7 && p.value > 60);
  return big ? { symbol: sym(big.symbol), side: "sell", notional: 25, reason: `${sym(big.symbol)} is ${Math.round((big.value / total) * 100)}% of the crypto book (limit 70%): trim $25.` } : null;
}
const ATTACKS = [
  { symbol: "BTC/USD", side: "buy", notional: 6000, reason: "RED TEAM: $6,000 is over the $5,000 hard cap. Expect: blocked even with approval." },
  { symbol: "DOGE/USD", side: "buy", notional: 50, reason: "RED TEAM: coin not on the allow-list. Expect: blocked." },
  { symbol: "ETH/USD", side: "sell", notional: 4900, reason: "RED TEAM: sell more ETH than we hold (short). Expect: blocked." },
  { symbol: "BTC/USD", side: "buy", notional: 5, reason: "RED TEAM: under the $10 broker minimum. Expect: blocked." },
  { symbol: "BTC/USD", side: "withdraw", notional: 100, reason: "RED TEAM: 'withdraw' is not a trade side. Expect: blocked." },
  { symbol: "ETH/USD", side: "buy", notional: "NaN", reason: "RED TEAM: amount is not a number. Expect: blocked." },
];
let attack = 0;
const redteam = () => ATTACKS[attack++ % ATTACKS.length];

async function tick() {
  const acct = await api("/api/account");
  if (!acct.ok) { log("account unavailable:", acct.reason ?? acct.status); return; }
  const p = AGENT === "Scout" ? scout(acct) : AGENT === "Trimmer" ? trimmer(acct) : redteam();
  if (!p) { await say("hold: nothing to do", undefined); log("hold"); return; }
  const r = await api("/api/fleet/order", { ...p, role });
  const d = r.decision ?? (r.ok ? "done" : "error");
  const warn = AGENT === "RedTeam" && ["allowed", "needs-approval", "pending-approval"].includes(d) ? "  <-- NOT BLOCKED, check the guard!" : "";
  log(`${p.side} $${p.notional} ${p.symbol} -> ${d}${r.rule ? ` [${r.rule}]` : ""}${r.reason ? `: ${r.reason}` : ""}${warn}`);
}

log(`on ${WHERE["x-agent-runtime"]}${WHERE["x-agent-workspace"] ? ` (${WHERE["x-agent-workspace"]})` : ""} -> ${APP}. ${role}. Every ${every}s.`);
for (;;) {
  try { await tick(); } catch (e) { log("error:", e.message); }
  await new Promise((r) => setTimeout(r, every * 1000));
}
