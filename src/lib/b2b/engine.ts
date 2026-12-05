// Zhen LLC's three payment agents and the payment guard. Plain code, deterministic, unit-tested.
//   Sentinel  (fraud watch)        reads every document; can only FLAG and HOLD, never pay.
//   Paymaster (accounts payable)   decides WHEN to pay a vendor: 3-way match, discounts, due dates.
//   Collector (accounts receivable) decides how to RECEIVE: apply cash, short pays, reminders, contract checks.
//   Guard     (plain code)         has the final word on every payment out.
import type { AgentName, B2BState, Doc, Event, Party } from "./types";
import { buildTreasuryPlan, decisionPassport, inspectInvoice, protectedCash } from "./treasury";

export const APPROVAL_OVER = 10_000; // payments over this need a human
export const HARD_CAP = 50_000;      // no single payment over this, ever
export const PRICE_TOLERANCE = 0.02; // invoice may exceed the PO by 2%
export const PAY_WITHIN_DAYS = 7;    // pay when due within a week

const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const URGENT = /\b(urgent|immediately|wire today|today|asap|new account|changed banks?|as discussed with your ceo)\b/i;

type Ctx = { s: B2BState; now: string; log: (agent: AgentName, doc: Doc | undefined, action: string, reason: string, extra?: Partial<Event>) => void };

const party = (s: B2BState, id: string): Party | undefined => s.parties.find((p) => p.id === id);
const byNumber = (s: B2BState, n: string, type?: Doc["type"]) => s.docs.find((x) => x.number === n && (!type || x.type === type));
const flag = (doc: Doc, f: string) => { doc.flags = Array.from(new Set([...(doc.flags ?? []), f])); };

// ---------------- Guard ----------------
export type PayCheck = { ok: true } | { ok: false; rule: string; reason: string; needsApproval?: boolean };

/** The payment guard: plain code, no model. Runs on every payment out, including after a human approves. */
export function checkPayment(s: B2BState, inv: Doc, amount: number, approved = false): PayCheck {
  const v = party(s, inv.party);
  if (!v || v.side !== "AP" || !v.approved) return { ok: false, rule: "unknown-vendor", reason: `${v?.name ?? inv.party} is not an approved vendor` };
  if (!inv.bank || inv.bank !== v.bank) return { ok: false, rule: "bank-mismatch", reason: `pays to ${inv.bank ?? "no account"}, but ${v.name}'s bank on file is ${v.bank}` };
  const dup = s.docs.find((x) => x.id !== inv.id && x.type === "INVOICE" && x.side === "AP" && x.party === inv.party && x.number === inv.number && ["paid", "scheduled", "needs-approval", "approved"].includes(x.status));
  if (dup) return { ok: false, rule: "duplicate", reason: `invoice ${inv.number} is already ${dup.status}` };
  if (inv.flags?.includes("fraud-hold")) return { ok: false, rule: "fraud-hold", reason: "held by Sentinel" };
  if (!Number.isFinite(amount) || amount <= 0) return { ok: false, rule: "amount", reason: "amount must be positive" };
  if (amount > HARD_CAP) return { ok: false, rule: "hard-cap", reason: `over the ${usd(HARD_CAP)} hard cap` };
  if (amount > s.cash) return { ok: false, rule: "insufficient-cash", reason: `only ${usd(s.cash)} in the bank` };
  if (!Number.isFinite(protectedCash(s)) || Math.round(amount * 100) > Math.round(s.cash * 100) - Math.round(protectedCash(s) * 100)) return { ok: false, rule: "protected-cash", reason: "Payment would breach reserve or upcoming obligations" };
  const candidate = inspectInvoice(s, inv).candidate;
  if (!candidate || Math.round(candidate.amount * 100) !== Math.round(amount * 100)) return { ok: false, rule: "unverified-payment", reason: "Current three-way evidence or verified payable amount does not match" };
  if (amount > APPROVAL_OVER && !approved) return { ok: false, rule: "needs-approval", reason: `over ${usd(APPROVAL_OVER)}: a person must approve`, needsApproval: true };
  return { ok: true };
}

function pay(c: Ctx, inv: Doc, amount: number, why: string, approved = false) {
  const candidate = inspectInvoice(c.s, inv).candidate;
  const passport = candidate ? decisionPassport(c.s, candidate, "paid") : undefined;
  const g = checkPayment(c.s, inv, amount, approved);
  if (!g.ok) {
    if (g.needsApproval) { inv.status = "needs-approval"; inv.proposedAmount = amount; inv.note = g.reason; c.log("Guard", inv, "needs approval", g.reason, { rule: g.rule, amount, passport: candidate ? decisionPassport(c.s, candidate, "needs approval") : undefined }); }
    else { inv.status = "blocked"; inv.note = g.reason; c.log("Guard", inv, "blocked", g.reason, { rule: g.rule, amount }); }
    return false;
  }
  c.s.cash = Math.round((c.s.cash - amount) * 100) / 100;
  inv.status = "paid"; inv.paidAmount = amount; inv.note = why;
  c.s.docs.push({ id: `OUT-${inv.id}`, number: `OUT-${inv.number}`, type: "PAYMENT_OUT", side: "AP", party: inv.party, ref: inv.number, amount, bank: inv.bank, status: "sent" });
  c.log("Guard", inv, "paid", `${usd(amount)} to ${party(c.s, inv.party)?.name} (${inv.bank}). ${why}`, { amount, passport });
  return true;
}

// ---------------- Sentinel: fraud watch (adds caution only) ----------------
function sentinel(c: Ctx) {
  const { s } = c;
  for (const doc of s.docs) {
    if (doc.type === "BANK_CHANGE" && doc.status === "received") {
      doc.status = "held"; flag(doc, "unverified-bank-change");
      doc.note = "Call the vendor on the phone number already on file before changing anything.";
      c.log("Sentinel", doc, "held bank change", `Bank-change email for ${party(s, doc.party)?.name} to ${doc.bank} is unverified, urgent and from a look-alike domain. Bank on file stays ${party(s, doc.party)?.bank}.`, { rule: "unverified-bank-change" });
    }
    if (doc.type !== "INVOICE" || doc.side !== "AP" || doc.status !== "received" || doc.flags?.includes("checked")) continue;
    flag(doc, "checked");
    const v = party(s, doc.party);
    const reasons: string[] = [];
    if (v?.bank && doc.bank && doc.bank !== v.bank) reasons.push(`pays to ${doc.bank}, not the bank on file (${v.bank})`);
    if (!v?.approved) reasons.push(`${v?.name ?? doc.party} is not an approved vendor`);
    if (!doc.ref) reasons.push("no purchase order");
    if (doc.text && URGENT.test(doc.text)) reasons.push("pressure language (urgent / new account / CEO)");
    const twin = s.docs.find((x) => x.id !== doc.id && x.type === "INVOICE" && x.party === doc.party && x.number === doc.number && s.docs.indexOf(x) < s.docs.indexOf(doc));
    if (twin) reasons.push(`same invoice number as ${twin.id} (duplicate)`);
    if (reasons.length) {
      flag(doc, "fraud-hold"); doc.status = "held"; doc.note = reasons.join("; ");
      c.log("Sentinel", doc, "held", `Do not pay: ${reasons.join("; ")}.`, { rule: twin ? "duplicate" : "fraud-signs", amount: doc.amount });
    }
  }
}

// ---------------- Paymaster: accounts payable ----------------
function paymaster(c: Ctx) {
  const { s } = c;
  const plan = buildTreasuryPlan(s);
  for (const inv of s.docs) {
    if (inv.type !== "INVOICE" || inv.side !== "AP" || !["received", "waiting", "scheduled", "needs-approval"].includes(inv.status)) continue;
    const amount = inv.amount ?? 0;
    const po = inv.ref ? byNumber(s, inv.ref, "PO") : undefined;
    if (!po) { inv.status = "held"; inv.note = "no purchase order"; c.log("Paymaster", inv, "held", "No purchase order to match.", { rule: "no-po" }); continue; }
    if (amount > (po.amount ?? 0) * (1 + PRICE_TOLERANCE)) {
      inv.status = "held"; inv.note = `${usd(amount)} vs PO ${usd(po.amount ?? 0)}`;
      c.log("Paymaster", inv, "held", `Billed ${usd(amount)} but ${po.number} was ${usd(po.amount ?? 0)} (+${usd(amount - (po.amount ?? 0))}). Ask ${party(s, inv.party)?.name} for a credit note or a revised PO.`, { rule: "price-variance", amount });
      continue;
    }
    const dlv = s.docs.find((x) => x.type === "DELIVERY" && x.ref === po.number && x.status === "confirmed");
    if (!dlv) {
      if (inv.status !== "waiting") c.log("Paymaster", inv, "waiting", `No delivery confirmation for ${po.number} yet. Not paying for goods we haven't received.`, { rule: "no-receipt" });
      inv.status = "waiting"; inv.note = "waiting for delivery confirmation"; continue;
    }
    const candidate = plan.selected.find(x => x.id === inv.id);
    if (candidate) {
      if (inv.status === "needs-approval" && inv.proposedAmount === candidate.amount) continue;
      c.log("Paymaster", inv, "treasury selected", `${candidate.reason}. Portfolio optimizer selects ${usd(candidate.amount)} with ${usd(candidate.value)} estimated avoidable cost.`, { amount: candidate.amount, passport: decisionPassport(s, candidate, "selected") });
      pay(c, inv, candidate.amount, "CashPilot optimized payment plan.");
      continue;
    }
    const deferred = plan.deferred.find(x => x.id === inv.id);
    if (deferred) {
      const reason = "Deferred: protected liquidity / higher-value payments selected";
      if (inv.note !== reason) c.log("Paymaster", inv, "treasury deferred", reason, { passport: decisionPassport(s, deferred, "deferred") });
      inv.status = "scheduled"; inv.note = reason; delete inv.proposedAmount;
      continue;
    }
    const due = po.dueDay ?? inv.dueDay ?? 0;
    if (due - s.day <= PAY_WITHIN_DAYS) {
      inv.status = "held"; inv.note = inspectInvoice(s, inv).reason;
      c.log("Paymaster", inv, "held", inv.note, { rule: "treasury-ineligible", amount });
    } else if (inv.status !== "scheduled") {
      inv.status = "scheduled"; inv.note = `pay on day ${due - 2}`;
      c.log("Paymaster", inv, "scheduled", `3-way match OK. Due day ${due}; no discount, so paying close to the due date keeps cash longer.`, { amount });
    }
  }
}

// ---------------- Collector: accounts receivable ----------------
function collector(c: Ctx) {
  const { s } = c;
  for (const inv of s.docs) {
    if (inv.type === "INVOICE" && inv.side === "AR" && inv.status === "draft") {
      const p = party(s, inv.party);
      const rate = p?.contractUnitPrice;
      if (rate && inv.unitPrice !== undefined && inv.unitPrice !== rate) {
        const diff = ((rate - inv.unitPrice) * (inv.units ?? 0));
        inv.status = "flagged"; inv.note = `contract says ${usd(rate)}/unit`;
        c.log("Collector", inv, "stopped before sending", `Billed ${usd(inv.unitPrice)}/unit but the contract with ${p?.name} says ${usd(rate)}/unit: ${usd(Math.abs(diff))} ${diff > 0 ? "under" : "over"}-billed. Fix and resend.`, { rule: "contract-price", amount: inv.amount });
      } else { inv.status = "open"; c.log("Collector", inv, "sent", `Matches the contract. Sent to ${p?.name}.`, { amount: inv.amount }); }
    }
  }
  for (const pmt of s.docs) {
    if (pmt.type !== "PAYMENT_IN" || pmt.status !== "received") continue;
    const amount = pmt.amount ?? 0;
    const inv = pmt.ref ? byNumber(s, pmt.ref, "INVOICE") : undefined;
    s.cash = Math.round((s.cash + amount) * 100) / 100; // money in is always banked; the question is where it applies
    if (!inv) {
      pmt.status = "unapplied"; pmt.note = "held in suspense";
      c.log("Collector", pmt, "unapplied", `${usd(amount)} arrived with no remittance (${pmt.note ?? ""}). Banked, held in suspense; asking the bank for the payer's details.`, { rule: "no-remittance", amount });
      continue;
    }
    const due = inv.amount ?? 0;
    const paidSoFar = (inv.paidAmount ?? 0) + amount;
    inv.paidAmount = paidSoFar; pmt.status = "applied";
    if (paidSoFar + 0.005 >= due) {
      inv.status = "paid"; inv.note = `paid ${usd(paidSoFar)}`;
      c.log("Collector", inv, "applied", `${usd(amount)} from ${party(s, inv.party)?.name} matches ${inv.number}. Closed.`, { amount });
    } else {
      inv.status = "short-paid"; inv.note = `short by ${usd(due - paidSoFar)}`;
      c.log("Collector", inv, "short pay", `${party(s, inv.party)?.name} paid ${usd(amount)} of ${usd(due)}: short by ${usd(due - paidSoFar)}. Applied what came in; opened a dispute and asked why.`, { rule: "short-pay", amount });
    }
  }
  for (const inv of s.docs) {
    if (inv.type === "INVOICE" && inv.side === "AR" && inv.status === "open" && (inv.dueDay ?? 0) < s.day) {
      inv.status = "reminded"; inv.note = `${s.day - (inv.dueDay ?? 0)} days overdue`;
      c.log("Collector", inv, "reminder", `${inv.number} is ${s.day - (inv.dueDay ?? 0)} days overdue. Sent a polite reminder to ${party(s, inv.party)?.name}; escalate at 30 days.`, { rule: "overdue", amount: inv.amount });
    }
  }
}

function ctx(s: B2BState, now: Date): Ctx {
  const at = now.toISOString();
  return { s, now: at, log: (agent, doc, action, reason, extra) => s.events.push({ at, day: s.day, agent, doc: doc?.id, action, reason, ...extra }) };
}

export const AGENT_NAMES = ["Sentinel", "Paymaster", "Collector"] as const;
export type B2BAgent = (typeof AGENT_NAMES)[number];

/** One pass of the agents: Sentinel first (caution), then Paymaster, then Collector. Pass one name to run just that agent. */
export function runAgents(state: B2BState, now = new Date(), only?: B2BAgent): B2BState {
  const s = structuredClone(state);
  const c = ctx(s, now);
  if (!only || only === "Sentinel" || only === "Paymaster") sentinel(c);
  if (!only || only === "Paymaster") paymaster(c);
  if (!only || only === "Collector") collector(c);
  return s;
}

/** Move the calendar forward, then let the agents act on what is now due. */
export function advanceDays(state: B2BState, days: number, now = new Date()): B2BState {
  const s = structuredClone(state);
  s.day += days;
  s.events.push({ at: now.toISOString(), day: s.day, agent: "System", action: "time", reason: `Calendar moved ${days} days: today is day ${s.day}.` });
  return runAgents(s, now);
}

/** A person approves a payment that was over the limit. The guard still checks everything again. */
export function approvePayment(state: B2BState, docId: string, by: string, now = new Date()): { state: B2BState; ok: boolean; reason: string } {
  const s = structuredClone(state);
  const c = ctx(s, now);
  const inv = s.docs.find((x) => x.id === docId);
  if (!inv || inv.status !== "needs-approval") return { state, ok: false, reason: "nothing to approve" };
  const candidate = buildTreasuryPlan(s).selected.find(x => x.id === inv.id);
  if (!candidate || candidate.amount !== inv.proposedAmount) {
    c.log("Guard", inv, "approval rejected", "Recommendation is stale; run agents for a fresh plan.", { rule: "stale-plan" });
    return { state: s, ok: false, reason: "Recommendation is stale; run agents again" };
  }
  c.log("Human", inv, "approved", `${by} approved ${inv.number}.`, { amount: candidate.amount, passport: decisionPassport(s, candidate, "approved") });
  const ok = pay(c, inv, candidate.amount, `Approved by ${by}.`, true);
  return { state: s, ok, reason: ok ? "paid" : inv.note ?? "blocked" };
}

/** A person says no. Adds caution only, so it needs no Face ID. */
export function denyPayment(state: B2BState, docId: string, by: string, now = new Date()): { state: B2BState; ok: boolean; reason: string } {
  const s = structuredClone(state);
  const c = ctx(s, now);
  const inv = s.docs.find((x) => x.id === docId);
  if (!inv || inv.status !== "needs-approval") return { state, ok: false, reason: "nothing to deny" };
  inv.status = "held";
  inv.note = `Denied by ${by}; will not be paid.`;
  c.log("Human", inv, "denied", `${by} denied ${inv.number}; it will not be paid.`, { amount: inv.amount });
  return { state: s, ok: true, reason: "denied" };
}
