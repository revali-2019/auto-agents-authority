// The case the other branch sends once it has flagged a transaction.
// This route does not decide the flag. It only checks the packet is readable.

export type FraudHistory = { at?: string; actor?: string; side?: string; symbol?: string; notional?: number; decision?: string };
export type FraudCase = {
  caseId: string;
  flaggedBy?: string;
  flagReason?: string;
  transaction: { at?: string; actor?: string; symbol: string; side: "buy" | "sell"; notional: number; proposalReason?: string };
  account?: { cash?: number; equity?: number; positions?: { symbol?: string; value?: number }[] };
  history?: FraudHistory[];
};

export function parseFraudCase(body: unknown): { ok: true; value: FraudCase } | { ok: false; reason: string } {
  if (!body || typeof body !== "object") return { ok: false, reason: "body must be an object" };
  const b = body as Record<string, unknown>;
  if (typeof b.caseId !== "string" || !/^[A-Za-z0-9_-]{1,80}$/.test(b.caseId))
    return { ok: false, reason: "caseId must be 1-80 letters, numbers, _ or -" };
  const tx = b.transaction;
  if (!tx || typeof tx !== "object") return { ok: false, reason: "transaction is required" };
  const t = tx as Record<string, unknown>;
  if (typeof t.symbol !== "string" || !t.symbol.trim()) return { ok: false, reason: "transaction.symbol is required" };
  if (t.side !== "buy" && t.side !== "sell") return { ok: false, reason: "transaction.side must be buy or sell" };
  const notional = typeof t.notional === "string" ? Number(t.notional) : t.notional;
  if (typeof notional !== "number" || !Number.isFinite(notional) || notional <= 0)
    return { ok: false, reason: "transaction.notional must be a positive number" };
  if (b.history !== undefined && !Array.isArray(b.history)) return { ok: false, reason: "history must be an array" };
  if (b.account !== undefined && (typeof b.account !== "object" || b.account === null || Array.isArray(b.account)))
    return { ok: false, reason: "account must be an object" };
  const account = b.account as FraudCase["account"];
  return {
    ok: true,
    value: {
      caseId: b.caseId,
      flaggedBy: typeof b.flaggedBy === "string" ? b.flaggedBy : undefined,
      flagReason: typeof b.flagReason === "string" ? b.flagReason : undefined,
      transaction: {
        at: typeof t.at === "string" ? t.at : undefined,
        actor: typeof t.actor === "string" ? t.actor : undefined,
        symbol: t.symbol,
        side: t.side,
        notional,
        proposalReason: typeof t.proposalReason === "string" ? t.proposalReason : undefined,
      },
      account,
      history: b.history as FraudHistory[] | undefined,
    },
  };
}
