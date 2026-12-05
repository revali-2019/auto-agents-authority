import { describe, expect, it } from "vitest";
import { advanceDays, approvePayment, checkPayment, runAgents } from "../src/lib/b2b/engine";
import { seedState, START_CASH } from "../src/lib/b2b/seed";
import { buildTreasuryPlan } from "../src/lib/b2b/treasury";

const run = () => runAgents(seedState(new Date("2026-12-05T20:00:00Z")));
const doc = (s: ReturnType<typeof run>, id: string) => s.docs.find((d) => d.id === id)!;

describe("Zhen LLC payment agents", () => {
  it("CashPilot chooses the most valuable feasible portfolio, not the first invoice", () => {
    const s = { ...seedState(), cash: 25_000 };
    const p = buildTreasuryPlan(s);
    expect(p.selected.map(x => x.id)).toEqual(["INV-A1001"]);
    expect(p.deferred.map(x => x.id)).toEqual(["INV-B2203"]);
    expect(p.value).toBe(9000);
    expect(p.cashAfter).toBe(12600);
    const payroll = buildTreasuryPlan({ ...s, obligations: 4000 });
    expect(payroll.selected.map(x => x.id)).toEqual(["INV-B2203"]);
    expect(payroll.cashAfter).toBeGreaterThanOrEqual(14000);
    expect(buildTreasuryPlan(s)).toEqual(p); // preview never mutates state
  });
  it("records linked evidence and authorization, then rejects a changed liquidity plan", () => {
    const s = run();
    expect(s.events.some(e => e.doc === "INV-A1001" && e.passport?.evidence.includes("PO-501"))).toBe(true);
    const changed = { ...s, cash: 20_000, obligations: 4000 };
    const r = approvePayment(changed, "INV-A1001", "demo-approver");
    expect(r.ok).toBe(false);
    expect(r.state.cash).toBe(changed.cash);
    expect(r.state.events.at(-1)?.rule).toBe("stale-plan");
  });
  it("uses the reviewed PO discount rather than an invoice claim", () => {
    const s = seedState();
    doc(s, "INV-B2203").discount = { pct: 99, untilDay: 100 };
    expect(buildTreasuryPlan(s).selected.find(x => x.id === "INV-B2203")?.amount).toBe(3116.4);
  });
  it("Paymaster: clean 3-way match over $10k waits for a human", () => {
    expect(doc(run(), "INV-A1001").status).toBe("needs-approval");
  });
  it("Sentinel holds the duplicate invoice", () => {
    expect(doc(run(), "INV-A1001-b").status).toBe("held");
  });
  it("Paymaster takes the 2% early-pay discount", () => {
    const s = run();
    expect(doc(s, "INV-B2203").status).toBe("paid");
    expect(doc(s, "INV-B2203").paidAmount).toBe(3116.4);
  });
  it("Paymaster holds an invoice above the PO", () => {
    expect(doc(run(), "INV-N3310").status).toBe("held");
  });
  it("Sentinel holds the bank-change fraud and its urgent invoice; the bank on file never changes", () => {
    const s = run();
    expect(doc(s, "BANK-CHG-01").status).toBe("held");
    expect(doc(s, "INV-B2210").status).toBe("held");
    expect(s.parties.find((p) => p.id === "brightline")!.bank).toBe("BofA ****2290");
  });
  it("Paymaster waits for a delivery confirmation", () => {
    expect(doc(run(), "INV-D4402").status).toBe("waiting");
  });
  it("Paymaster schedules a not-yet-due invoice and pays it when due", () => {
    const s = run();
    expect(doc(s, "INV-N3320").status).toBe("scheduled");
    expect(doc(advanceDays(s, 30), "INV-N3320").status).toBe("paid");
  });
  it("Invoice from a non-vendor with no PO is held", () => {
    expect(doc(run(), "INV-G77").status).toBe("held");
  });
  it("Collector: full pay closes, short pay disputed, overdue reminded, contract mismatch stopped, unknown cash unapplied", () => {
    const s = run();
    expect(doc(s, "INV-O9001").status).toBe("paid");
    expect(doc(s, "INV-K9002").status).toBe("short-paid");
    expect(doc(s, "INV-P9003").status).toBe("reminded");
    expect(doc(s, "INV-O9004").status).toBe("flagged");
    expect(doc(s, "PAY-IN-3").status).toBe("unapplied");
  });
  it("cash: start + receipts - payments", () => {
    const s = run();
    expect(s.cash).toBe(START_CASH + 18_000 + 9_500 + 4_999 - 3116.4);
  });
  it("human approval pays, and the guard still runs", () => {
    const r = approvePayment(run(), "INV-A1001", "rbee");
    expect(r.ok).toBe(true);
    expect(doc(r.state, "INV-A1001").status).toBe("paid");
  });
  it("guard: approval can't override a bank mismatch or the hard cap", () => {
    const s = run();
    expect(checkPayment(s, doc(s, "INV-B2210"), 45_000, true)).toMatchObject({ ok: false, rule: "bank-mismatch" });
    const big = { ...doc(s, "INV-A1001"), id: "X", number: "X", amount: 60_000, status: "received" };
    expect(checkPayment(s, big, 60_000, true)).toMatchObject({ ok: false, rule: "hard-cap" });
  });
});
