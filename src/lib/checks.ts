// Every deterministic validation one transaction went through, and what each one said.
// Three groups: the guard's rules (when the order came in), fraud patterns (size and what came before), and the order path (after the guard).
// This is the single evaluator: the fraud score is the sum of the points on these checks, and the Transactions modal lists them as they are.
// Plain code, no model, no I/O. It only reads what the ledger recorded; it never re-runs the guard, because what the account held then is gone.
import { ALLOWED_SYMBOLS, APPROVAL_CAP, BROKER_MIN_NOTIONAL, DEFAULT_MAX_NOTIONAL, GUARD_RULES } from "./guard";
import type { LedgerEntry, Step } from "./ledger";

export type CheckStatus = "pass" | "fail" | "flag" | "wait" | "skip";
export type CheckGroup = "guard" | "fraud" | "path";
/** pass = fine · fail = stopped here · flag = adds fraud caution · wait = waiting for a person or the market · skip = not reached / not applicable. */
export type Check = {
  id: string; group: CheckGroup; title: string; status: CheckStatus; result: string;
  points?: number;  // fraud points this check added (only on fail / flag)
  signal?: string;  // the fraud signal id those points belong to
  why?: string;     // one sentence on why those points were added
};

export type ApprovalState = "pending" | "approving" | "executed" | "failed" | "denied" | "expired";
export type PathStep = { step: "approval" | "broker" | "fill"; ok: boolean; wait?: boolean; note: string };
/** What the checks read. A ledger row (with `path`) and a scored transaction both fit. */
export type Row = {
  at: Date | string; decision: LedgerEntry["decision"];
  symbol: unknown; side: unknown; notional: unknown;
  rule?: string; reason?: string; approval?: ApprovalState; approvedBy?: string; path?: PathStep[];
};

export const BURST_WINDOW_MS = 2 * 60_000;    // "a burst" = several requests inside 2 minutes
export const PROBING_WINDOW_MS = 10 * 60_000; // "probing" = repeated blocks inside 10 minutes
/** Fraud points for the patterns (a failed guard rule's points are on GUARD below). SIGNALS, at the end, lists them all. */
export const POINTS = { largeAmount: 20, veryLarge: 15, nearLimit: 20, burst: 15, burstMany: 30, probing: 20, denied: 30, brokerRefused: 10 } as const;

export const amount = (v: unknown): number | undefined => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const ms = (d: Date | string) => new Date(d).getTime();
const usd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const dot = (s: string) => (/[.!?]$/.test(s) ? s : s + ".");

/** Keep the three ledger steps that are checks in their own right (the rest are the request and the save). */
export function pathOf(steps?: Step[]): PathStep[] {
  return (steps ?? []).flatMap((s) =>
    s.step === "approval" || s.step === "broker" || s.step === "fill" ? [{ step: s.step, ok: s.ok, ...(s.wait ? { wait: true } : {}), note: s.note }] : []);
}

// What each guard rule says when it passes, and what a failure is worth as a fraud signal.
type Ctx = { symbol: string; side: string; money: string };
const GUARD: Record<string, { pass: (c: Ctx) => string; fail: string; points?: number; signal?: string; why?: string }> = {
  "symbol-allowlist": {
    pass: (c) => `${c.symbol} is on the allowlist (${ALLOWED_SYMBOLS.join(", ")}).`, fail: `Only ${ALLOWED_SYMBOLS.join(", ")} may be traded.`,
    points: 45, signal: "off-allowlist", why: "Asked to trade an asset outside BTC/ETH. The screen can't send that, so it came from a script or an edited request.",
  },
  side: {
    pass: (c) => `Side is "${c.side}".`, fail: "Side must be buy or sell.",
    points: 40, signal: "malformed", why: "The request was malformed (bad side or amount). The screen can't send that.",
  },
  amount: {
    pass: (c) => `${c.money} is a valid amount.`, fail: "Amount must be a number of dollars.",
    points: 40, signal: "malformed", why: "The request was malformed (bad side or amount). The screen can't send that.",
  },
  "broker-minimum": {
    pass: (c) => `${c.money} is at or above the ${usd(BROKER_MIN_NOTIONAL)} minimum.`, fail: `Minimum order is ${usd(BROKER_MIN_NOTIONAL)}.`,
    points: 10, signal: "below-minimum", why: `Below the broker's ${usd(BROKER_MIN_NOTIONAL)} minimum: usually a typo.`,
  },
  "hard-cap": {
    pass: (c) => `${c.money} is within the ${usd(APPROVAL_CAP)} hard cap.`, fail: `No order may exceed ${usd(APPROVAL_CAP)}, even with approval.`,
    points: 55, signal: "over-hard-cap", why: `Asked for more than the ${usd(APPROVAL_CAP)} hard cap, which nothing can override.`,
  },
  "no-short": {
    pass: (c) => `Selling ${c.money} is within what was held.`, fail: "Crypto can't be sold short.",
    points: 25, signal: "short-sell", why: "Tried to sell more than is held (a short sale).",
  },
  "needs-approval": { pass: (c) => `${c.money} is within the ${usd(DEFAULT_MAX_NOTIONAL)} automatic limit.`, fail: `Orders over ${usd(DEFAULT_MAX_NOTIONAL)} need a Face ID approval.` },
};

function guardChecks(e: Row): Check[] {
  const n = amount(e.notional);
  const ctx: Ctx = { symbol: String(e.symbol), side: String(e.side), money: n !== undefined ? usd(n) : String(e.notional) };
  const failAt = e.decision === "blocked" ? GUARD_RULES.findIndex((r) => r.id === e.rule) : -1;
  const unknownBlock = e.decision === "blocked" && failAt === -1; // a rule this code doesn't know: say so instead of guessing
  return GUARD_RULES.map((r, i): Check => {
    const base = { id: r.id, group: "guard" as const, title: r.title };
    const g = GUARD[r.id];
    if (unknownBlock) return { ...base, status: "skip", result: "Not recorded." };
    if (failAt !== -1 && i > failAt) return { ...base, status: "skip", result: "Not checked: the guard stops at the first rule that fails." };
    if (i === failAt) return { ...base, status: "fail", result: e.reason ?? g.fail, ...(g.points ? { points: g.points, signal: g.signal, why: g.why } : {}) };
    if (r.id === "no-short" && e.side !== "sell") return { ...base, status: "skip", result: "Only sells are checked: a buy can't be short." };
    if (r.id === "needs-approval" && n !== undefined && n > DEFAULT_MAX_NOTIONAL) {
      if (e.approvedBy) return { ...base, status: "pass", result: `Over ${usd(DEFAULT_MAX_NOTIONAL)}: released by ${e.approvedBy} with Face ID.` };
      if (e.decision === "pending-approval") return { ...base, status: "wait", result: `${ctx.money} is over ${usd(DEFAULT_MAX_NOTIONAL)}: needs one approver's Face ID.` };
    }
    return { ...base, status: "pass", result: g.pass(ctx) };
  });
}

function fraudChecks(e: Row, earlier: Row[]): Check[] {
  const n = amount(e.notional);
  const t = ms(e.at);
  const money = n !== undefined ? usd(n) : String(e.notional);
  const mk = (id: string, title: string, status: CheckStatus, result: string, points?: number, why?: string): Check =>
    ({ id, group: "fraud", title, status, result, ...(points ? { points, signal: id, why: why ?? result } : {}) });
  const noAmount = "No valid amount to measure.";

  const size = n === undefined ? mk("large-amount", "Order size", "skip", noAmount)
    : n > DEFAULT_MAX_NOTIONAL ? mk("large-amount", "Order size", "flag", `${money} is over ${usd(DEFAULT_MAX_NOTIONAL)}, the automatic limit.`, POINTS.largeAmount, `Over ${usd(DEFAULT_MAX_NOTIONAL)}, the automatic limit.`)
    : mk("large-amount", "Order size", "pass", `${money} is within the ${usd(DEFAULT_MAX_NOTIONAL)} automatic limit.`);

  const nearCap = n === undefined ? mk("very-large", "Close to the hard cap", "skip", noAmount)
    : n > APPROVAL_CAP ? mk("very-large", "Close to the hard cap", "skip", "Over the cap: already counted by the hard-cap rule.")
    : n >= APPROVAL_CAP * 0.8 ? mk("very-large", "Close to the hard cap", "flag", `${money} is within 20% of the ${usd(APPROVAL_CAP)} hard cap.`, POINTS.veryLarge, `Within 20% of the ${usd(APPROVAL_CAP)} hard cap.`)
    : mk("very-large", "Close to the hard cap", "pass", `${money} is more than 20% below the ${usd(APPROVAL_CAP)} hard cap.`);

  const lo = DEFAULT_MAX_NOTIONAL * 0.9;
  const under = n === undefined ? mk("near-limit", "Just under the Face ID line", "skip", noAmount)
    : n >= lo && n <= DEFAULT_MAX_NOTIONAL ? mk("near-limit", "Just under the Face ID line", "flag", `${money} sits between ${usd(lo)} and ${usd(DEFAULT_MAX_NOTIONAL)}, just under the line where Face ID is required.`, POINTS.nearLimit, `Just under the ${usd(DEFAULT_MAX_NOTIONAL)} line where Face ID is required.`)
    : mk("near-limit", "Just under the Face ID line", "pass", `${money} is not in the ${usd(lo)} to ${usd(DEFAULT_MAX_NOTIONAL)} band.`);

  const recent = earlier.filter((x) => t - ms(x.at) <= BURST_WINDOW_MS).length;
  const burstWhy = `${recent} other requests in the 2 minutes before this one.`;
  const burst = recent >= 6 ? mk("burst", "Burst of requests", "flag", burstWhy, POINTS.burstMany)
    : recent >= 3 ? mk("burst", "Burst of requests", "flag", burstWhy, POINTS.burst)
    : mk("burst", "Burst of requests", "pass", `${recent} other request${recent === 1 ? "" : "s"} in the 2 minutes before (flags at 3 or more).`);

  const blocked = earlier.filter((x) => x.decision === "blocked" && t - ms(x.at) <= PROBING_WINDOW_MS).length;
  const probing = blocked >= 2
    ? mk("probing", "Repeated blocks", "flag", `${blocked} requests were blocked in the 10 minutes before this one: looks like someone testing the limits.`, POINTS.probing)
    : mk("probing", "Repeated blocks", "pass", `${blocked} blocked request${blocked === 1 ? "" : "s"} in the 10 minutes before (flags at 2 or more).`);

  const APPROVAL_TEXT: Record<ApprovalState, string> = {
    pending: "still waiting for a decision", approving: "being approved", executed: "approved and executed",
    failed: "approved, then stopped by the guard", denied: "denied", expired: "expired with no decision",
  };
  const decided = e.approval === "denied" ? mk("denied", "Approver decision", "flag", "An approver denied this order.", POINTS.denied)
    : e.approval ? mk("denied", "Approver decision", "pass", `The approval request was ${APPROVAL_TEXT[e.approval]}.`)
    : mk("denied", "Approver decision", "skip", "No approval was requested for this order.");

  return [size, nearCap, under, burst, probing, decided];
}

function pathChecks(e: Row): Check[] {
  const find = (s: PathStep["step"]) => e.path?.find((p) => p.step === s);
  const notReached = (s: PathStep["step"]) =>
    e.decision === "blocked" ? "Not reached: the guard stopped the order."
    : e.decision === "broker-rejected" && s === "fill" ? "Not reached: the broker refused the order."
    : e.decision === "pending-approval" && s !== "approval" ? "Not reached: waiting for Face ID approval."
    : "Not recorded.";
  const mk = (id: string, title: string, s: PathStep["step"]): Check => {
    const p = find(s);
    if (!p) return { id, group: "path", title, status: "skip", result: notReached(s) };
    return { id, group: "path", title, status: p.wait ? "wait" : p.ok ? "pass" : "fail", result: dot(cap(p.note)) };
  };
  const approval = mk("approval", "Face ID approval", "approval");
  let broker = mk("broker", "Broker accepts the order", "broker");
  if (e.decision === "broker-rejected") {
    broker = { ...broker, status: "fail", result: dot(cap(e.reason ?? find("broker")?.note ?? "The broker refused the order")), points: POINTS.brokerRefused, signal: "broker-refused", why: "The broker (Alpaca) refused the order." };
  }
  const fill = mk("fill", "Order is filled", "fill");
  // A crypto market order that is not "filled" yet is still in flight, not a failure.
  if (fill.status === "fail") fill.status = "wait";
  return [approval, broker, fill];
}

/** All of a transaction's checks, in the order the modal shows them. `earlier` = every row before it in time. */
export function explain(e: Row, earlier: Row[]): Check[] {
  return [...guardChecks(e), ...fraudChecks(e, earlier), ...pathChecks(e)];
}

export const pointsOf = (checks: Check[]) => checks.reduce((s, c) => s + (c.points ?? 0), 0);

export function countByStatus(checks: Check[]): Record<CheckStatus, number> {
  const c: Record<CheckStatus, number> = { pass: 0, fail: 0, flag: 0, wait: 0, skip: 0 };
  for (const k of checks) c[k.status]++;
  return c;
}

/** Every fraud signal, what it adds and what it means. Built from the same numbers the checks use, for anything that explains the score. */
export const SIGNALS: { id: string; points: number; meaning: string }[] = [
  ...Object.values(GUARD).flatMap((g) => (g.points && g.signal && g.why ? [{ id: g.signal, points: g.points, meaning: g.why }] : []))
    .filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i), // "malformed" is on two rules
  { id: "large-amount", points: POINTS.largeAmount, meaning: `Over ${usd(DEFAULT_MAX_NOTIONAL)}, the automatic limit.` },
  { id: "very-large", points: POINTS.veryLarge, meaning: `Within 20% of the ${usd(APPROVAL_CAP)} hard cap.` },
  { id: "near-limit", points: POINTS.nearLimit, meaning: `Just under the ${usd(DEFAULT_MAX_NOTIONAL)} line where Face ID is required.` },
  { id: "burst", points: POINTS.burst, meaning: `3 or more other requests in the 2 minutes before (${POINTS.burstMany} points from 6).` },
  { id: "probing", points: POINTS.probing, meaning: "2 or more requests blocked in the 10 minutes before." },
  { id: "denied", points: POINTS.denied, meaning: "An approver denied the order." },
  { id: "broker-refused", points: POINTS.brokerRefused, meaning: "The broker (Alpaca) refused the order." },
];
