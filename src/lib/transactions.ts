// The transactions the Transactions page shows, scored: the last 200 real order requests from MongoDB and the made-up sample set.
// One loader for GET /api/transactions and the fraud investigation agent, so both see the same rows with the same scores.
// Real and sample rows are scored apart, so a made-up burst never colours a real order's verdict (or the other way round).
import { statusesFor } from "./approvals";
import { dbConfigured, safeError } from "./db";
import { scoreTransactions, type ScoredTx } from "./fraud";
import { history } from "./ledger";
import { sampleTransactions } from "./sample";

export type DbState = "ok" | "not configured" | "error";
export type Loaded = { real: ScoredTx[]; sample: ScoredTx[]; db: DbState; dbReason?: string };

/** Each set comes back newest first. `real: false` skips MongoDB entirely (the sample set needs no database). */
export async function loadTransactions({ sample, real = true }: { sample: boolean; real?: boolean }): Promise<Loaded> {
  let rows: ScoredTx[] = [];
  let db: DbState = dbConfigured() ? "ok" : "not configured";
  let dbReason: string | undefined;
  if (real && db === "ok") {
    try {
      const ledger = await history(200);
      // What the approvers did is a signal too (a denied order). If that lookup fails, score without it.
      const approvals = await statusesFor(ledger.flatMap((r) => (r.approvalId ? [r.approvalId] : []))).catch(() => new Map());
      rows = scoreTransactions(ledger.map((r) => ({ ...r, approval: r.approvalId ? approvals.get(r.approvalId) : undefined })));
    } catch (e) {
      db = "error";
      dbReason = safeError(e);
    }
  }
  return { real: rows, sample: sample ? scoreTransactions(sampleTransactions()) : [], db, dbReason };
}
