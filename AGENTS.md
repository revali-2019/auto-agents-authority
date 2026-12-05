# AGENTS.md

Two kinds of agents touch this repo. This file covers both.

## 1. The agents in the product

**Atlas** is our trading agent. It runs in a Coder workspace (`agents/atlas/atlas.mjs`), claims trade tasks from the app, and proposes one order per task. A **Vercel Workflow** run takes each proposal through the **guard** (plain code, `src/lib/guard.ts`, unit-tested). Orders over $1,000 pause for a human approver's **Face ID**. Atlas holds no broker or database keys and can never approve.

- What each agent may and may not do, and the task flow diagram: [`agents/README.md`](agents/README.md)
- How to run Atlas on Coder, step by step: [`README.md`](README.md#run-atlas-the-trading-agent-on-coder)
- Architecture, rules and API: [`design.md`](design.md)

## Atlas: role, inputs, business logic, prompt

**Role.** Atlas is a cautious crypto trading agent on an Alpaca **paper** account (no real money). Each time it is asked, it proposes exactly **one** action: buy, sell or hold, for BTC/USD or ETH/USD. It proposes; it never places, approves or skips anything.

**Where it runs.**

| | Atlas on Coder | Atlas in the app |
|---|---|---|
| Code | `agents/atlas/atlas.mjs` | `src/lib/agent.ts` + `src/lib/rules.ts` |
| Triggered by | a trade task (Agent history tab, `POST /api/atlas/tasks`) | Ask Atlas to trade (Trading tab), or every 60 s |
| Brain | the rules below | the rules below; Claude only if `ANTHROPIC_API_KEY` is set (not set today) |

**Inputs.** The account from `GET /api/account`: cash, equity, and positions (value and unrealized P&L per coin). On Coder, also the task's `ask` (optional symbol, side, amount, note).

**Business logic** (plain code, the same in both places):

1. **Specific task:** if the task names a symbol, side and amount, propose exactly that. The guard still decides.
2. **Keep balance:** keep about **$300** in each of BTC and ETH. If the lower coin is at least $10 below target and there is cash, buy it, by the smaller of the gap, **$50** and the cash (minimum $10).
3. **Take profit:** otherwise, if a coin is up more than **$5** and worth at least $30, sell up to **$25** of it.
4. **Hold:** otherwise hold.

Every proposal carries a one-sentence reason a non-trader understands, for example *"ETH is $206 below its $300 target, so I'm topping it up by $50."*

**Output contract** (validated with zod in `src/lib/tasks.ts`):

```json
{ "action": "buy | sell | hold", "symbol": "BTC/USD | ETH/USD", "notional": 50, "reason": "one plain sentence", "agent": "Atlas" }
```

**What happens to the proposal** (the guard, `src/lib/guard.ts`, plain code with unit tests; no model decides):

| Proposal | Result |
|---|---|
| Not BTC/USD or ETH/USD, not buy/sell, not a number | blocked |
| Under $10 | blocked (Alpaca's minimum) |
| $10 to $1,000 | runs automatically: Alpaca paper, then the MongoDB log |
| $1,000 to $5,000 | waits for any 1 of 4 approvers' **Face ID** (a Vercel Workflow run pauses, up to 15 min), then the guard checks again |
| Over $5,000 | blocked, even with approval |
| Selling more than held | blocked |

**Prompt** (used only if the Claude brain is switched on; from `src/lib/agent.ts`):

```text
You are Atlas, a cautious crypto trading agent working on a PAPER account (no real money).
Each time you are called, propose exactly one action: buy, sell, or hold, for BTC/USD or ETH/USD.
Limits: only BTC/USD and ETH/USD; orders from $10 to $1000 run automatically; orders over $1000
(up to $5000) wait for a human approver's Face ID, so only propose one when you have a strong reason;
you cannot sell more than you hold.
A separate guard written in code checks every proposal; anything outside the limits is blocked and
counts against you.
Prefer small, steady trades. Keep a reasonable balance between BTC and ETH. Hold when nothing is worth doing.
Give your reason in one or two plain sentences that a non-trader understands.
```

**Never.** Atlas never holds Alpaca or MongoDB keys, never approves (there is no approve call it can make), never trades anything but BTC/USD and ETH/USD, and never sees the trade PIN in a chat. It gets the PIN only as an environment variable in its workspace.

**Changing Atlas.** Change the rules in `src/lib/rules.ts` **and** `agents/atlas/atlas.mjs` together, and update this section in the same commit.

## Payments B2B agents (Zhen LLC, simulated money)

| Agent | Job | Decides | Can't |
|---|---|---|---|
| **Paymaster** | Accounts payable | CashPilot portfolio selection: 3-way match, verified PO terms, maximize estimated avoidable loss within the protected cash budget | Pay a new bank account, breach reserves, skip the guard |
| **Collector** | Accounts receivable | How to receive: apply payments to invoices, open a dispute on a short pay, remind on overdue, stop an invoice that doesn't match the contract, hold unidentified cash in suspense | Write off or change a client's terms |
| **Sentinel** | Fraud watch | Holds bank-change emails, invoices to a non-file bank, non-vendors, no PO, urgency/CEO pressure, duplicates | Pay or approve anything: it only adds caution |

The payment guard (`checkPayment()` in `src/lib/b2b/engine.ts`) has the final word: approved vendor, bank on file, no duplicate, current three-way evidence and amount, protected cash, over $10,000 needs a person, over $50,000 never. Approval must recheck current recommendation. CashPilot's optimizer (`src/lib/b2b/treasury.ts`) is read-only and cannot approve or execute; scenario projections must never change the ledger. Decision Passport stores evidence-linked structured events, not authenticated or immutable audit records. Scenarios: `src/lib/b2b/seed.ts`; tests: `tests/b2b.test.ts` and `tests/guard.test.ts`.

## 2. Rules for AI coding agents working on this code

- Paper money only (Alpaca paper, BTC/USD and ETH/USD). Never add a live-trading path or real keys.
- The guard decides, never a model. Any guard change needs a test in `tests/guard.test.ts`.
- No secrets in the repo (it is public): keys live in Vercel and `.env.local`.
- Agents get the app's URL and PIN only, never Alpaca or MongoDB keys, and no approve tool.
- Change the flow, change `design.md` and the README diagrams in the same commit.
- Next.js 16 notes (generated by Next.js, kept below): read `node_modules/next/dist/docs/` before using an API you haven't checked.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
