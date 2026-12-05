// B2B payments simulation for Zhen LLC. Simulated money only (no bank, no broker).
export type Side = "AP" | "AR";
export type DocType = "PO" | "DELIVERY" | "INVOICE" | "CONTRACT" | "BANK_CHANGE" | "PAYMENT_IN" | "PAYMENT_OUT";
export type AgentName = "Paymaster" | "Collector" | "Sentinel" | "Guard" | "Human" | "System";

export type Party = { id: string; name: string; side: Side; bank?: string; approved: boolean; terms?: string; contractUnitPrice?: number };

export type Doc = {
  id: string;            // unique key
  number: string;        // number printed on the document (duplicates share it)
  type: DocType;
  side: Side;
  party: string;         // party id
  amount?: number;
  ref?: string;          // PO number for invoices / delivery; invoice number for payments in
  units?: number; unitPrice?: number;
  dueDay?: number;       // simulation day the invoice is due
  discount?: { pct: number; untilDay: number };
  bank?: string;         // bank account printed on an AP invoice
  text?: string;         // email / memo text
  status: string;
  note?: string;
  flags?: string[];
  paidAmount?: number;
  approved?: boolean;
  // Reviewed synthetic PO terms only; never take these from incoming email.
  lateFee?: number;
  operationalLoss?: number;
  proposedAmount?: number;
};

export type DecisionPassport = {
  evidence: string[];
  cash: number;
  reserve: number;
  obligations: number;
  proposedAmount: number;
  estimatedValue: number;
  decision: string;
};

export type Event = { at: string; day: number; agent: AgentName; doc?: string; action: string; amount?: number; reason: string; rule?: string; passport?: DecisionPassport };

export type B2BState = {
  _id: "state";
  rev?: number;          // bumped on every save (stops two agents overwriting each other)
  company: string;
  day: number;
  cash: number;
  startCash: number;
  reserve?: number;
  obligations?: number;
  resetAt: string;
  parties: Party[];
  docs: Doc[];
  events: Event[];
};
