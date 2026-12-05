// Fraud check for past transactions: plain code, no model, every point has a stated reason.
// It only ever adds caution: a score goes up with warning signs and nothing in here lowers it, loosens a rule or approves anything.
// The warning signs come from src/lib/checks.ts (the same checks the Transactions modal lists); this file adds them up and names the class.
import { explain, pathOf, pointsOf, amount, type ApprovalState, type PathStep } from "./checks";
import type { LedgerEntry } from "./ledger";

export type { ApprovalState } from "./checks";
export type FraudClass = "none" | "possible" | "high";
export const POSSIBLE_AT = 30; // score >= 30: possible fraud
export const HIGH_AT = 60;     // score >= 60: likely fraud

export const FRAUD_LABEL: Record<FraudClass, string> = {
  none: "No fraud",
  possible: "Possible fraud",
  high: "Likely fraud",
};

export type Signal = { id: string; points: number; why: string };

/** A ledger row plus the two things the ledger itself can't say: its id and what happened to its approval request. */
export type TxInput = LedgerEntry & { id: string; approval?: ApprovalState; sample?: boolean };

export type ScoredTx = {
  id: string; at: Date | string;
  actor: "human" | "agent"; side: unknown; symbol: unknown; notional: unknown;
  decision: LedgerEntry["decision"]; rule?: string; reason?: string; agentReason?: string;
  status?: string; avgPrice?: number | null; approvedBy?: string; approval?: ApprovalState;
  path: PathStep[];   // the approval / broker / fill steps, so the modal can show them
  sample?: boolean;   // made-up row from src/lib/sample.ts
  score: number; classification: FraudClass; signals: Signal[];
};

const ms = (d: Date | string) => new Date(d).getTime();

export function classify(score: number): FraudClass {
  return score >= HIGH_AT ? "high" : score >= POSSIBLE_AT ? "possible" : "none";
}

/** Score every row. Newest first, as the table shows them. */
export function scoreTransactions(rows: TxInput[]): ScoredTx[] {
  const asc = [...rows].sort((a, b) => ms(a.at) - ms(b.at)).map((e) => ({ ...e, path: pathOf(e.steps) }));
  const scored = asc.map((e, i): ScoredTx => {
    const checks = explain(e, asc.slice(0, i));
    const signals = checks.flatMap((c) => (c.points && c.signal ? [{ id: c.signal, points: c.points, why: c.why ?? c.result }] : []));
    const score = Math.min(100, pointsOf(checks));
    return {
      id: e.id, at: e.at, actor: e.actor ?? "human", side: e.side, symbol: e.symbol, notional: e.notional,
      decision: e.decision, rule: e.rule, reason: e.reason, agentReason: e.agentReason,
      status: e.status, avgPrice: e.avgPrice, approvedBy: e.approvedBy, approval: e.approval,
      path: e.path, ...(e.sample ? { sample: true } : {}),
      score, classification: classify(score), signals,
    };
  });
  return scored.reverse();
}

export type Summary = { total: number; none: number; possible: number; high: number; flaggedAmount: number };

export function summarize(txs: ScoredTx[]): Summary {
  const s: Summary = { total: txs.length, none: 0, possible: 0, high: 0, flaggedAmount: 0 };
  for (const t of txs) {
    s[t.classification]++;
    if (t.classification !== "none") s.flaggedAmount += amount(t.notional) ?? 0;
  }
  s.flaggedAmount = Math.round(s.flaggedAmount * 100) / 100;
  return s;
}
