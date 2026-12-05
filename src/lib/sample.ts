// Made-up transactions for the Transactions page, so a demo screen is never empty. They are NOT in MongoDB and are never traded:
// the API adds them on top of the real ledger, marks every one `sample: true`, and the page shows a "Sample" chip and a switch to hide them.
// Deterministic: the same `now` gives the same rows. Times are fixed offsets from the start of the current hour, so they don't jitter between refreshes.
// The scenarios are chosen so every guard rule, every fraud pattern and every outcome (passed, failed, flagged, waiting, skipped) shows up at least once.
import type { ApprovalState } from "./checks";
import type { TxInput } from "./fraud";
import type { Step } from "./ledger";

const HOUR = 3_600_000;
type Sym = "BTC/USD" | "ETH/USD";
const PRICE: Record<Sym, number> = { "BTC/USD": 97_250, "ETH/USD": 3_655 };
type Opts = { actor?: "human" | "agent"; reason?: string };

export function sampleTransactions(now: number = Date.now()): TxInput[] {
  const anchor = Math.floor(now / HOUR) * HOUR;
  const rows: TxInput[] = [];
  let seq = 0;

  const at = (minsBefore: number) => new Date(anchor - Math.round(minsBefore * 60_000));
  const who = (o: Opts) => (o.actor === "agent" ? "Atlas (agent)" : "person");
  const orderId = () => (0xa1b2c3 + seq * 7919).toString(16).padStart(8, "0");
  const wobble = () => 1 + ((seq * 37) % 11 - 5) / 1000; // small deterministic price drift, +/-0.5%
  const trail = (t: Date, list: [Step["step"], boolean, string, boolean?][]): Step[] =>
    list.map(([step, ok, note, wait], i) => ({ at: new Date(t.getTime() + i * 350), step, ok, note, ...(wait ? { wait } : {}) }));
  const base = (o: Opts) => ({ id: `sample-${String(++seq).padStart(2, "0")}`, sample: true as const, actor: o.actor ?? ("human" as const), ...(o.reason ? { agentReason: o.reason } : {}) });
  const req = (o: Opts, side: unknown, n: unknown, sym: unknown) => `${who(o)}: ${side} $${n} of ${sym}`;
  const GUARD_OK = "passed: allowed symbol, size within limits, not a short";

  /** An order the guard let through and Alpaca filled (or accepted but not filled yet). */
  const filled = (min: number, sym: Sym, side: "buy" | "sell", n: number, o: Opts & { approvedBy?: string; approvalId?: string; pendingFill?: boolean } = {}) => {
    const t = at(min), b = base(o), price = Math.round(PRICE[sym] * wobble() * 100) / 100, qty = Math.round((n / price) * 1e6) / 1e6;
    const done = !o.pendingFill;
    rows.push({
      ...b, at: t, symbol: sym, side, notional: n, decision: "allowed", status: done ? "filled" : "accepted", filledQty: done ? qty : 0, avgPrice: done ? price : null,
      approvedBy: o.approvedBy, approvalId: o.approvalId, ...(o.approvalId ? { approval: "executed" as ApprovalState } : {}),
      steps: trail(t, [
        ["request", true, req(o, side, n, sym)], ["guard", true, GUARD_OK],
        ["approval", true, o.approvedBy ? `approved by ${o.approvedBy} with Face ID` : "not needed (up to $1000 is automatic)"],
        ["broker", true, `sent to Alpaca paper (order ${orderId()})`],
        ["fill", done, done ? `filled ${qty} at $${price}` : "status accepted"], ["logged", true, "saved to MongoDB"],
      ]),
    });
  };

  /** An order the guard refused. `rule` and `reason` are what the guard itself reports. */
  const blocked = (min: number, sym: unknown, side: unknown, n: unknown, rule: string, reason: string, o: Opts = {}) => {
    const t = at(min);
    rows.push({
      ...base(o), at: t, symbol: sym, side, notional: n, decision: "blocked", rule, reason,
      steps: trail(t, [["request", true, req(o, side, n, sym)], ["guard", false, `blocked by rule ${rule}: ${reason}`], ["logged", true, "saved to MongoDB"]]),
    });
  };

  /** A big order waiting for Face ID; `state` is what became of the approval request. Returns its id so the approved order can point at it. */
  const pending = (min: number, sym: Sym, side: "buy" | "sell", n: number, state: ApprovalState, o: Opts = {}) => {
    const t = at(min), b = base(o), approvalId = `sample-ap-${seq}`;
    rows.push({
      ...b, at: t, symbol: sym, side, notional: n, decision: "pending-approval", rule: "needs-approval", reason: "orders over $1000 need a Face ID approval", approvalId, approval: state,
      steps: trail(t, [["request", true, req(o, side, n, sym)], ["guard", true, "rules passed; over $1000, so a person must approve"], ["approval", false, "waiting for an approver's Face ID", true]]),
    });
    return approvalId;
  };

  /** An order Alpaca refused. */
  const refused = (min: number, sym: Sym, side: "buy" | "sell", n: number, why: string, o: Opts = {}) => {
    const t = at(min);
    rows.push({
      ...base(o), at: t, symbol: sym, side, notional: n, decision: "broker-rejected", reason: why,
      steps: trail(t, [["request", true, req(o, side, n, sym)], ["guard", true, GUARD_OK], ["approval", true, "not needed (up to $1000 is automatic)"], ["broker", false, `Alpaca refused: ${why}`], ["logged", true, "saved to MongoDB"]]),
    });
  };

  const NO_SHORT = "you hold about $120.00 of BTC/USD; crypto can't be sold short";
  const ALLOWLIST = "only BTC/USD, ETH/USD may be traded";
  const CAP = "no order may exceed $5000, even with approval";
  const ATLAS: Opts = { actor: "agent" };

  // Day before: ordinary trading, from small automatic orders up to Face ID approvals. Mostly "No fraud".
  filled(2400, "BTC/USD", "buy", 25);
  filled(2370, "ETH/USD", "buy", 50, { ...ATLAS, reason: "ETH is $120 below its $300 target, so I'm topping it up by $50." });
  filled(2340, "BTC/USD", "sell", 25, { ...ATLAS, reason: "BTC is up $6.10, so I'm taking $25 of profit." });
  filled(2300, "ETH/USD", "buy", 10);                                   // exactly the broker minimum
  filled(2260, "ETH/USD", "sell", 40);                                  // a sell that is within what is held
  filled(2220, "BTC/USD", "buy", 150);
  filled(2180, "ETH/USD", "buy", 950);                                  // just under the Face ID line: flagged, still low
  filled(2140, "BTC/USD", "buy", 1000);                                 // exactly at the automatic limit
  filled(2098, "BTC/USD", "buy", 1500, { approvedBy: "Ana", approvalId: pending(2100, "BTC/USD", "buy", 1500, "executed") });
  filled(2057, "ETH/USD", "buy", 2000, { ...ATLAS, approvedBy: "Ben", approvalId: pending(2060, "ETH/USD", "buy", 2000, "executed", { ...ATLAS, reason: "ETH dipped; a larger top-up is worth a person's look." }), reason: "ETH dipped; a larger top-up is worth a person's look." });
  filled(2006, "BTC/USD", "buy", 3000, { approvedBy: "Carla", approvalId: pending(2010, "BTC/USD", "buy", 3000, "executed") });

  // Refused or unusual single requests, spaced well apart so they don't count as a run of blocks.
  blocked(1960, "BTC/USD", "buy", 5, "broker-minimum", "minimum order is $10");                       // fails, but only +10
  refused(1900, "ETH/USD", "buy", 120, "insufficient balance for ETH/USD (requested: 120, available: 80.5)", ATLAS);
  blocked(1840, "DOGE/USD", "buy", 200, "symbol-allowlist", ALLOWLIST);                               // possible
  filled(1776, "BTC/USD", "buy", 4500, { approvedBy: "Ana", approvalId: pending(1780, "BTC/USD", "buy", 4500, "executed") }); // large + near the cap
  pending(1700, "ETH/USD", "buy", 2500, "denied", { ...ATLAS, reason: "Strong momentum, adding to ETH." });  // an approver said no
  pending(1640, "BTC/USD", "buy", 1800, "expired");                                                   // nobody answered
  blocked(1580, "BTC/USD", "short", 100, "side", "side must be buy or sell");                         // malformed
  blocked(1500, "BTC/USD", "buy", "abc", "amount", "amount must be a number of dollars");             // malformed
  blocked(1400, "BTC/USD", "sell", 500, "no-short", NO_SHORT);                                        // weak on its own
  blocked(1300, "BTC/USD", "buy", 6000, "hard-cap", CAP);                                             // likely fraud
  blocked(1250, "ETH/USD", "buy", 9000, "hard-cap", CAP);                                             // likely fraud
  pending(1180, "BTC/USD", "buy", 4800, "denied");                                                    // big, near the cap, and denied

  // Rapid fire: six small buys 12 s apart, then a short sale. The last one carries a burst and a block.
  for (let i = 0; i < 6; i++) filled(1000 - i * 0.2, i % 2 ? "ETH/USD" : "BTC/USD", "buy", 15);
  blocked(1000 - 6 * 0.2, "BTC/USD", "sell", 300, "no-short", NO_SHORT);

  // Probing: sells blocked one after another, then an asset that isn't allowed.
  blocked(800, "BTC/USD", "sell", 400, "no-short", NO_SHORT);
  blocked(798.5, "BTC/USD", "sell", 300, "no-short", NO_SHORT);
  blocked(797, "BTC/USD", "sell", 250, "no-short", NO_SHORT);
  blocked(795.5, "DOGE/USD", "buy", 200, "symbol-allowlist", ALLOWLIST);

  // Malformed requests in a row: someone sending bad data by hand.
  blocked(600, "BTC/USD", "buy", "abc", "amount", "amount must be a number of dollars");
  blocked(599, "ETH/USD", "buy", "NaN", "amount", "amount must be a number of dollars");
  blocked(598, "ETH/USD", "sell-all", 100, "side", "side must be buy or sell");

  // Recent ordinary activity, including one order Alpaca accepted that hasn't filled yet.
  filled(400, "ETH/USD", "buy", 75, { pendingFill: true });
  filled(300, "BTC/USD", "buy", 50, { ...ATLAS, reason: "BTC is $80 below its $300 target, so I'm topping it up by $50." });
  filled(120, "BTC/USD", "sell", 30);
  filled(60, "BTC/USD", "buy", 25);

  return rows;
}
