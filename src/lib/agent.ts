// Atlas, the trading agent. Claude looks at the account and prices and PROPOSES one action.
// It never places orders itself: the proposal goes through executeOrder() -> guard -> Alpaca, like a person's.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { getAccount, getPositions, getQuotes } from "./alpaca";
import { ALLOWED_SYMBOLS, APPROVAL_CAP, BROKER_MIN_NOTIONAL, DEFAULT_MAX_NOTIONAL } from "./guard";
import { recent } from "./ledger";
import { rulesDecide } from "./rules";

export const AGENT_MODEL = "claude-opus-5-5";
export const agentConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY);

export const Proposal = z.object({
  action: z.enum(["buy", "sell", "hold"]),
  symbol: z.enum(["BTC/USD", "ETH/USD"]),
  notional: z.number().describe("Dollar amount of the order. Ignored for hold."),
  reason: z.string().describe("One or two plain sentences: why this action now."),
});
export type Proposal = z.infer<typeof Proposal>;

const SYSTEM = `You are Atlas, a cautious crypto trading agent working on a PAPER account (no real money).
Each time you are called, propose exactly one action: buy, sell, or hold, for BTC/USD or ETH/USD.
Limits: only ${ALLOWED_SYMBOLS.join(" and ")}; orders from $${BROKER_MIN_NOTIONAL} to $${DEFAULT_MAX_NOTIONAL} run automatically; orders over $${DEFAULT_MAX_NOTIONAL} (up to $${APPROVAL_CAP}) wait for a human approver's Face ID, so only propose one when you have a strong reason; you cannot sell more than you hold.
A separate guard written in code checks every proposal; anything outside the limits is blocked and counts against you.
Prefer small, steady trades. Keep a reasonable balance between BTC and ETH. Hold when nothing is worth doing.
Give your reason in one or two plain sentences that a non-trader understands.`;

export async function snapshot() {
  const [a, pos, quotes, log] = await Promise.all([
    getAccount(), getPositions(), getQuotes([...ALLOWED_SYMBOLS]).catch(() => ({})), recent(8).catch(() => []),
  ]);
  return {
    cash: Number(a.cash), equity: Number(a.equity), dayPL: Number(a.equity) - Number(a.last_equity),
    positions: pos.map((p) => ({ symbol: p.symbol, value: Number(p.market_value), unrealizedPL: Number(p.unrealized_pl) })),
    quotes,
    recentOrders: log.map((e) => ({ at: e.at, actor: e.actor ?? "human", side: e.side, symbol: e.symbol, notional: e.notional, decision: e.decision, rule: e.rule })),
  };
}

/** Which brain Atlas uses: built-in rules (default, no key) or Claude (only if ANTHROPIC_API_KEY is set). */
export type Brain = "rules" | "claude";
export const brain = (): Brain => (agentConfigured() ? "claude" : "rules");

export type Decision = { ok: true; brain: Brain; proposal: Proposal; snapshot: Awaited<ReturnType<typeof snapshot>> } | { ok: false; reason: string };

export async function decide(): Promise<Decision> {
  const snap = await snapshot();
  if (!agentConfigured()) return { ok: true, brain: "rules", proposal: rulesDecide(snap), snapshot: snap };
  const client = new Anthropic();
  try {
    const res = await client.messages.parse({
      model: AGENT_MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: "low", format: zodOutputFormat(Proposal) },
      messages: [{ role: "user", content: `Current state (JSON):\n${JSON.stringify(snap)}\n\nPropose one action.` }],
    });
    if (res.stop_reason === "refusal") return { ok: false, reason: "The model declined to answer." };
    if (!res.parsed_output) return { ok: false, reason: "The model's answer could not be read." };
    return { ok: true, brain: "claude", proposal: res.parsed_output, snapshot: snap };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, reason: "The Claude API key was rejected." };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, reason: "Claude API rate limit; try again in a moment." };
    if (e instanceof Anthropic.APIError) return { ok: false, reason: `Claude API error ${e.status ?? ""}: ${e.message}` };
    return { ok: false, reason: (e as Error).message };
  }
}
