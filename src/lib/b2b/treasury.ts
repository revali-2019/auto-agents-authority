// CashPilot-inspired exact whole-invoice selection for the synthetic Zhen LLC ledger.
// Pure, deterministic, read-only: never approves or writes money.
import type { B2BState, Doc, DecisionPassport } from "./types";

export const DEFAULT_RESERVE = 10_000;
const cents = (n: number) => Math.round(n * 100);
const money = (n: number) => n / 100;
const finite = (n: number) => Number.isFinite(n) && n >= 0;

export function protectedCash(s: B2BState) {
  const reserve = s.reserve ?? DEFAULT_RESERVE;
  const obligations = s.obligations ?? 0;
  if (!finite(reserve) || !finite(obligations) || !finite(s.cash)) return Infinity;
  return money(cents(reserve) + cents(obligations));
}

export type Candidate = {
  id: string; number: string; amount: number; value: number; due: boolean;
  evidence: string[]; reason: string;
};

export function inspectInvoice(s: B2BState, inv: Doc): { candidate?: Candidate; reason: string } {
  const fail = (reason: string) => ({ reason });
  if (inv.type !== "INVOICE" || inv.side !== "AP" || !["received", "waiting", "scheduled", "needs-approval"].includes(inv.status)) return fail("Not an outstanding AP invoice");
  const vendor = s.parties.find(p => p.id === inv.party && p.side === "AP");
  if (!vendor?.approved || !vendor.bank || vendor.bank !== inv.bank) return fail("Unapproved vendor or bank mismatch");
  if (inv.flags?.includes("fraud-hold")) return fail("Sentinel hold");
  if (inv.text && /\b(urgent|immediately|wire today|today|asap|new account|changed banks?|as discussed with your ceo)\b/i.test(inv.text)) return fail("Unverified pressure language");
  const duplicate = s.docs.find(x => x.type === "INVOICE" && x.side === "AP" && x.party === inv.party && x.number === inv.number && x.id !== inv.id && (["paid", "needs-approval", "approved"].includes(x.status) || s.docs.indexOf(x) < s.docs.indexOf(inv)));
  if (duplicate) return fail("Duplicate invoice");
  const po = s.docs.find(x => x.type === "PO" && x.side === "AP" && x.party === inv.party && x.number === inv.ref && x.status === "open");
  const dlv = s.docs.find(x => x.type === "DELIVERY" && x.side === "AP" && x.party === inv.party && x.ref === po?.number && x.status === "confirmed");
  const face = inv.amount ?? NaN;
  if (!po || !dlv || !finite(face) || face <= 0 || !finite(po.amount ?? NaN) || cents(face) > Math.round(cents(po.amount!) * 1.02)) return fail("Missing or invalid three-way match");
  const discount = po.discount; // reviewed PO, not invoice text
  const validDiscount = discount && finite(discount.pct) && discount.pct < 100 && Number.isFinite(discount.untilDay) && s.day <= discount.untilDay;
  const amount = validDiscount ? money(Math.round(cents(face) * (1 - discount.pct / 100))) : money(cents(face));
  if (amount <= 0 || amount > 50_000) return fail("Invalid amount or hard cap");
  const dueDay = po.dueDay ?? inv.dueDay; // legacy seeded states predate reviewed PO due dates
  const due = dueDay !== undefined && Number.isFinite(dueDay) && dueDay - s.day <= 7;
  if (!due && !(validDiscount && discount.pct > 0)) return fail("Not yet due; no current verified discount");
  const fee = finite(po.lateFee ?? 0) ? po.lateFee ?? 0 : 0;
  const loss = finite(po.operationalLoss ?? 0) ? po.operationalLoss ?? 0 : 0;
  const value = money(cents(face) - cents(amount) + (due ? cents(fee) + cents(loss) : 0));
  return { candidate: { id: inv.id, number: inv.number, amount, value, due, evidence: [inv.id, po.id, dlv.id], reason: due ? "Matched; due within 7 days" : "Matched; verified early-payment discount" }, reason: "Eligible" };
}

export function buildTreasuryPlan(s: B2BState) {
  const floor = protectedCash(s);
  const budget = Number.isFinite(floor) ? Math.max(0, cents(s.cash) - cents(floor)) : 0;
  const candidates = s.docs.flatMap(d => {
    const result = inspectInvoice(s, d);
    return result.candidate ? [result.candidate] : [];
  });
  // Exact knapsack for this small demo. Larger books require the original MILP service.
  let best = { ids: [] as string[], cost: 0, value: 0, due: 0 };
  const supported = candidates.length <= 18 && Number.isFinite(floor);
  function visit(i: number, ids: string[], cost: number, value: number, due: number) {
    if (cost > budget) return;
    if (i === candidates.length) {
      if (value > best.value || (value === best.value && (due > best.due || (due === best.due && cost < best.cost)))) best = { ids, cost, value, due };
      return;
    }
    visit(i + 1, ids, cost, value, due);
    const c = candidates[i];
    visit(i + 1, [...ids, c.id], cost + cents(c.amount), value + cents(c.value), due + Number(c.due));
  }
  if (supported) visit(0, [], 0, 0, 0);
  return {
    supported, reserve: s.reserve ?? DEFAULT_RESERVE, obligations: s.obligations ?? 0,
    budget: money(budget), cashAfter: money(cents(s.cash) - best.cost), total: money(best.cost),
    value: money(best.value), selected: candidates.filter(c => best.ids.includes(c.id)),
    deferred: candidates.filter(c => !best.ids.includes(c.id)),
  };
}

export function decisionPassport(s: B2BState, candidate: Candidate, decision: string): DecisionPassport {
  return { evidence: candidate.evidence, cash: s.cash, reserve: s.reserve ?? DEFAULT_RESERVE,
    obligations: s.obligations ?? 0, proposedAmount: candidate.amount, estimatedValue: candidate.value, decision };
}
