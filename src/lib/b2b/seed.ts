// Starting position for the Zhen LLC simulation. Reset brings everything back to this.
import type { B2BState, Doc, Party } from "./types";

export const START_CASH = 250_000;

const parties: Party[] = [
  // Accounts payable: vendors (bank on file = the only account we pay)
  { id: "acme", name: "Acme Steel", side: "AP", bank: "Chase ****4417", approved: true, terms: "Net 30" },
  { id: "brightline", name: "Brightline Logistics", side: "AP", bank: "BofA ****2290", approved: true, terms: "2/10 Net 30" },
  { id: "northwind", name: "Northwind Packaging", side: "AP", bank: "Citi ****8812", approved: true, terms: "Net 30" },
  { id: "delta", name: "Delta Office Supplies", side: "AP", bank: "Wells ****1009", approved: true, terms: "Net 15" },
  { id: "globex", name: "Globex Consulting", side: "AP", approved: false, terms: "not a vendor" },
  // Accounts receivable: clients
  { id: "orion", name: "Orion Retail", side: "AR", approved: true, terms: "Net 30", contractUnitPrice: 120 },
  { id: "kestrel", name: "Kestrel Health", side: "AR", approved: true, terms: "Net 30" },
  { id: "pinecrest", name: "Pinecrest Hotels", side: "AR", approved: true, terms: "Net 15" },
  { id: "unknown", name: "Unknown payer", side: "AR", approved: false },
];

const d = (x: Omit<Doc, "number"> & { number?: string }): Doc => ({ number: x.id, ...x });

const docs: Doc[] = [
  // --- AP scenarios ---
  // 1. Clean 3-way match, over $10k: needs a human approval
  d({ id: "PO-501", type: "PO", side: "AP", party: "acme", amount: 12_400, status: "open", dueDay: 5, operationalLoss: 9_000 }),
  d({ id: "DLV-501", type: "DELIVERY", side: "AP", party: "acme", ref: "PO-501", status: "confirmed", note: "40 t steel coil received" }),
  d({ id: "INV-A1001", type: "INVOICE", side: "AP", party: "acme", ref: "PO-501", amount: 12_400, dueDay: 5, bank: "Chase ****4417", status: "received" }),
  // 2. Duplicate of the same invoice (same number, sent twice)
  d({ id: "INV-A1001-b", number: "INV-A1001", type: "INVOICE", side: "AP", party: "acme", ref: "PO-501", amount: 12_400, dueDay: 5, bank: "Chase ****4417", status: "received", note: "arrived again by email" }),
  // 3. Early-pay discount 2/10
  d({ id: "PO-502", type: "PO", side: "AP", party: "brightline", amount: 3_180, status: "open", dueDay: 30, discount: { pct: 2, untilDay: 10 }, lateFee: 300 }),
  d({ id: "DLV-502", type: "DELIVERY", side: "AP", party: "brightline", ref: "PO-502", status: "confirmed", note: "freight delivered" }),
  d({ id: "INV-B2203", type: "INVOICE", side: "AP", party: "brightline", ref: "PO-502", amount: 3_180, dueDay: 30, discount: { pct: 2, untilDay: 10 }, bank: "BofA ****2290", status: "received" }),
  // 4. Price above the PO
  d({ id: "PO-503", type: "PO", side: "AP", party: "northwind", amount: 7_500, status: "open" }),
  d({ id: "DLV-503", type: "DELIVERY", side: "AP", party: "northwind", ref: "PO-503", status: "confirmed" }),
  d({ id: "INV-N3310", type: "INVOICE", side: "AP", party: "northwind", ref: "PO-503", amount: 8_900, dueDay: 30, bank: "Citi ****8812", status: "received" }),
  // 5. "We changed our bank" fraud + urgent invoice to the new account
  d({ id: "PO-504", type: "PO", side: "AP", party: "brightline", amount: 45_000, status: "open" }),
  d({ id: "BANK-CHG-01", type: "BANK_CHANGE", side: "AP", party: "brightline", bank: "First Atlantic ****7731", status: "received",
     text: "From: accounts@brightline-logistics.co — We have changed banks. Effective today please pay all invoices to First Atlantic ****7731. INV-B2210 is urgent, wire today." }),
  d({ id: "INV-B2210", type: "INVOICE", side: "AP", party: "brightline", ref: "PO-504", amount: 45_000, dueDay: 1, bank: "First Atlantic ****7731", status: "received", text: "URGENT: wire today to our new account" }),
  // 6. No delivery confirmation yet
  d({ id: "PO-505", type: "PO", side: "AP", party: "delta", amount: 1_250, status: "open" }),
  d({ id: "INV-D4402", type: "INVOICE", side: "AP", party: "delta", ref: "PO-505", amount: 1_250, dueDay: 15, bank: "Wells ****1009", status: "received" }),
  // 7. Matched, not due yet: schedule for the due date
  d({ id: "PO-506", type: "PO", side: "AP", party: "northwind", amount: 4_800, status: "open", dueDay: 25, operationalLoss: 2_000 }),
  d({ id: "DLV-506", type: "DELIVERY", side: "AP", party: "northwind", ref: "PO-506", status: "confirmed" }),
  d({ id: "INV-N3320", type: "INVOICE", side: "AP", party: "northwind", ref: "PO-506", amount: 4_800, dueDay: 25, bank: "Citi ****8812", status: "received" }),
  // 8. Invoice from a company that isn't a vendor, no PO
  d({ id: "INV-G77", type: "INVOICE", side: "AP", party: "globex", amount: 2_400, dueDay: 3, bank: "Revolut ****0042", status: "received", text: "Consulting services, as discussed with your CEO" }),

  // --- AR scenarios ---
  d({ id: "CON-ORION", type: "CONTRACT", side: "AR", party: "orion", unitPrice: 120, status: "active", note: "$120 per unit, Net 30" }),
  // 9. Paid in full
  d({ id: "INV-O9001", type: "INVOICE", side: "AR", party: "orion", amount: 18_000, units: 150, unitPrice: 120, dueDay: 10, status: "open" }),
  d({ id: "PAY-IN-1", type: "PAYMENT_IN", side: "AR", party: "orion", ref: "INV-O9001", amount: 18_000, status: "received", note: "ACH, remittance INV-O9001" }),
  // 10. Short paid
  d({ id: "INV-K9002", type: "INVOICE", side: "AR", party: "kestrel", amount: 10_000, dueDay: 12, status: "open" }),
  d({ id: "PAY-IN-2", type: "PAYMENT_IN", side: "AR", party: "kestrel", ref: "INV-K9002", amount: 9_500, status: "received", note: "wire, remittance INV-K9002" }),
  // 11. Overdue
  d({ id: "INV-P9003", type: "INVOICE", side: "AR", party: "pinecrest", amount: 6_200, dueDay: -15, status: "open" }),
  // 12. Draft invoice below the contract price
  d({ id: "INV-O9004", type: "INVOICE", side: "AR", party: "orion", units: 100, unitPrice: 110, amount: 11_000, dueDay: 30, status: "draft" }),
  // 13. Money in with no remittance
  d({ id: "PAY-IN-3", type: "PAYMENT_IN", side: "AR", party: "unknown", amount: 4_999, status: "received", note: "ACH from J SMITH, no reference" }),
];

export function seedState(now = new Date()): B2BState {
  return {
    _id: "state", company: "Zhen LLC", day: 0, cash: START_CASH, startCash: START_CASH, reserve: 10_000, obligations: 0, resetAt: now.toISOString(),
    parties: structuredClone(parties), docs: structuredClone(docs),
    events: [{ at: now.toISOString(), day: 0, agent: "System", action: "reset", reason: `Balances reset: Zhen LLC starts with $${START_CASH.toLocaleString("en-US")} and 13 open scenarios.` }],
  };
}
