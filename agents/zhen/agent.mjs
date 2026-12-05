#!/usr/bin/env node
// One Zhen LLC payment agent (Sentinel, Paymaster or Collector) running in a Coder workspace.
// Every few seconds it wakes up and asks the app to run ITS rules on the current documents,
// then prints what it decided. Money moves only through the app's payment guard.
//   AGENT=Paymaster APP_URL=https://ea-auto-agents.vercel.app TRADE_PIN=... node agents/zhen/agent.mjs
import { hostname } from "node:os";
// Who am I and where: shown on the app's "Agents on Coder" panel. Coder sets CODER=true in every workspace.
const WHERE = { "x-agent-runtime": process.env.CODER ? "coder" : "local", "x-agent-workspace": process.env.CODER_WORKSPACE_NAME || "", "x-agent-host": hostname() };
const APP = (process.env.APP_URL || "https://ea-auto-agents.vercel.app").replace(/\/$/, "");
const PIN = process.env.TRADE_PIN || "";
const AGENT = process.env.AGENT || "";
const EVERY = Math.max(3, Number(process.env.POLL_SEC || { Sentinel: 5, Paymaster: 8, Collector: 10 }[AGENT] || 8)) * 1000;
if (!["Sentinel", "Paymaster", "Collector"].includes(AGENT)) { console.error("Set AGENT to Sentinel, Paymaster or Collector."); process.exit(1); }
if (!PIN) { console.error("Set TRADE_PIN."); process.exit(1); }

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), `[${AGENT}]`, ...a);
const usd = (n) => (n === undefined ? "" : ` $${Number(n).toLocaleString("en-US")}`);
const seen = new Set();
const key = (e) => `${e.at}|${e.agent}|${e.doc}|${e.action}`;

async function tick(first) {
  const res = await fetch(`${APP}/api/b2b`, {
    method: "POST", headers: { "content-type": "application/json", "x-trade-pin": PIN, "x-agent": AGENT, ...WHERE },
    body: JSON.stringify({ action: "run", agent: AGENT }), signal: AbortSignal.timeout(20000),
  });
  const j = await res.json().catch(() => ({}));
  if (res.status === 401) { log("PIN rejected; stopping."); process.exit(1); }
  if (!j.ok) { log("app said:", j.reason ?? res.status); return; }
  const mine = (j.state.events || []).filter((e) => e.agent === AGENT || (AGENT === "Paymaster" && e.agent === "Guard"));
  for (const e of mine) {
    if (seen.has(key(e))) continue;
    seen.add(key(e));
    if (!first) log(`${e.action}${e.doc ? ` ${e.doc}` : ""}${usd(e.amount)}${e.rule ? ` [${e.rule}]` : ""} - ${e.reason}`);
  }
  if (first) log(`on Coder -> ${APP}. Zhen LLC cash $${Number(j.state.cash).toLocaleString("en-US")}, day ${j.state.day}. Checking every ${EVERY / 1000}s.`);
}

let first = true;
for (;;) {
  try { await tick(first); first = false; } catch (e) { log("error:", e.message); }
  await new Promise((r) => setTimeout(r, EVERY));
}
