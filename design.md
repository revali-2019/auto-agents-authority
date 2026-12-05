# Design — Auto Agents Authority

Agentic Finance Hack, New York, 2026-12-05. Live: https://ea-auto-agents.vercel.app

Keep this file true. Anyone (person or agent) changing the app reads it first and updates it in the same commit. The flow diagrams in `README.md` (Mermaid) are part of this: change the flow, change the diagram in the same commit.

## What it is

Agents that act on money by themselves, inside limits enforced in code. The model may propose; plain code (the guard) decides; every decision is logged.

- **Core (kept): trust score.** An agent's authority (its order cap) widens with a clean record and narrows fast after a bad action. *Not built yet; next slice.*
- **Second use case (forming): fraud agent.** Watches messages and proposed actions for fraud signs. It may only add caution (flag, hold, cut trust), never approve or loosen. *First slice built: the Transactions page scores past orders (see "Fraud check"); it only shows a verdict, it does not block or release anything. Second slice (prototype): an investigation agent can be launched on a flagged transaction to confirm fraud or find a false positive (see "Fraud investigation agent"); it only reads, and its verdict is advice.*
- **Fraud investigator (Archil).** Another branch decides the flag. `POST /api/fraud/investigate` sends that case to an Archil microVM (`agents/fraud/investigate.mjs`). The model proposes; `policyGate` can only tighten it to a hold. It never places or releases an order. *Wired in: on the Transactions page, one flagged transaction (`sample-20`) is investigated by it, live in the same modal; see "Fraud investigation agent".*

Paper money only: Alpaca paper, BTC/USD and ETH/USD. The trading host is a constant in code (`src/lib/alpaca.ts`); no setting can point it at a live account.

## Architecture

```
Browser (TradePanel)
   │  person: POST /api/orders {symbol, side, notional}   agent: POST /api/agent/run
   │  (both need header x-trade-pin)                       │ Atlas = Claude (src/lib/agent.ts) reads account,
   │                                                       │ positions, prices, last orders -> proposes ONE
   │                                                       │ {action, symbol, notional, reason}; hold = stop
   ▼                                                       ▼
executeOrder() (src/lib/execute.ts) — the one path for every order
   1 request ─► 2 guard (src/lib/guard.ts, plain code, unit-tested)
                     │ blocked ─► log + return rule/reason
                     ▼ allowed
                3 broker: Alpaca paper market order (client_order_id = aaa-<uuid>)
                4 fill: re-read order after ~400 ms
                5 logged: MongoDB "orders" (decision + every step with timestamps)
```

| Piece | File | Notes |
|---|---|---|
| Agent (Atlas) | `src/lib/agent.ts`, `src/lib/rules.ts` | Default brain = built-in rules (plain code, no AI key): keep ~$300 in each of BTC and ETH, top up the low one by up to $50, take $25 profit when a coin is up > $5, else hold. Claude is used only if `ANTHROPIC_API_KEY` is ever set. Proposes only; never calls the broker. Every run saved in `agent_runs`. |
| Order path | `src/lib/execute.ts` | guard → Alpaca → ledger; used by people and the agent alike. Ledger marks `actor` and the agent's reason. |
| Guard | `src/lib/guard.ts` | Pure function `checkOrder()`. No model, no I/O. Tests in `tests/guard.test.ts`. |
| Alpaca client | `src/lib/alpaca.ts` | Paper host constant. Crypto: market, `gtc`; $10 broker minimum; fee 0.25% taken in kind. |
| Ledger | `src/lib/ledger.ts` | MongoDB `orders`: one document per request, with `steps[]`. `history(200)` = deeper read with ids, for Transactions. |
| Checks | `src/lib/checks.ts` | `explain(row, earlier)`: every validation one transaction went through (guard rules, fraud patterns, order path) and what each said. The one evaluator: the score and the modal both use it. Pure; reads only what the ledger recorded. `tests/checks.test.ts`. |
| Fraud check | `src/lib/fraud.ts` | `scoreTransactions()` adds up the points on the checks and names the class; `summarize()`. No model, no I/O. `tests/fraud.test.ts`. |
| Sample data | `src/lib/sample.ts` | `sampleTransactions()`: 45 made-up rows covering every rule, pattern and outcome. Deterministic, never stored or traded. `tests/sample.test.ts` keeps the coverage honest. |
| Transactions loader | `src/lib/transactions.ts` | `loadTransactions()`: ledger rows joined with their approvals, plus the sample rows, each set scored on its own. Shared by `/api/transactions` and the investigation agent, so both see the same rows and scores. |
| Investigation agent | `src/lib/investigate/` | `index.ts` (open the case, run, save), `recipes.ts` (workflows), `tools.ts` (read-only tools), `claude.ts` (Claude loop), `demo.ts` (no-key script), `archil.ts` (case packet for, and answer from, the Archil investigator), `run.ts` (live-view state), `types.ts` (events). See "Fraud investigation agent". `tests/investigate.test.ts`, `tests/archil.test.ts` (runs the real `/api/fraud/investigate` route and investigator with a fake disk and a scripted Gemini). |
| Starting balance | `src/lib/baseline.ts` | MongoDB `settings/_id:"baseline"`: first balance seen; reset via `POST /api/baseline`. |
| Trade PIN | `src/lib/pin.ts` | Trading is closed unless `TRADE_PIN` is set and sent. Fails closed. |
| DB | `src/lib/db.ts` | One shared MongoClient; errors never print the connection string. |

### API

| Route | What |
|---|---|
| `GET /api/health` | `{db: "connected" \| "not configured" \| "error"}` |
| `GET /api/account` | cash, equity, day P&L, **baseline** (starting balance), positions |
| `GET /api/orders` | last 20 ledger entries with steps |
| `POST /api/orders` | guard → Alpaca → ledger; returns `decision`, `rule`/`order`, `steps` |
| `GET /api/transactions[?sample=0]` | last 200 ledger rows **plus the 45 sample rows** (`?sample=0` hides them), each with `score` (0–100), `classification` (`none`/`possible`/`high`), `signals[]`, `path[]` and `sample: true` on made-up rows; plus `summary`, `db` state and `sample: {on, count}`. Flagged rows also carry `recipe`, the investigation workflow they would get. Real and sample rows are scored apart so they never colour each other. No PIN (read only, like `GET /api/orders`). |
| `GET /api/investigate` | which investigator runs (`mode`: `claude` with `ANTHROPIC_API_KEY`, else `demo`), `model`, `needsPin`, the `recipes` (workflows with their steps and `runner`: `local` or `archil`), and `archil` (`ready`: Archil and Gemini are set; `model`) |
| `POST /api/investigate {id, fresh?}` | investigates one flagged transaction and streams the run as NDJSON, one event per line (see "Fraud investigation agent"). A transaction whose recipe runs on Archil goes to `POST /api/fraud/investigate`; `fresh: true` gives it a new case id, so it runs again instead of answering from the disk. 400 bad id, 401 trade PIN missing or wrong (Claude mode, or an Archil recipe), 404 unknown id, 409 not flagged, 503 no database for a real row. Stops when the client disconnects. `maxDuration` 300 s. |
| `POST /api/agent/run` | Atlas proposes one action; buy/sell goes through `executeOrder` (PIN) |
| `POST /api/baseline` | reset starting balance to now (PIN) |
| `GET /api/approvals/:id` | one approval + its workflow run status |
| `GET/POST /api/atlas/tasks` | list tasks / (PIN) give Atlas on Coder a task; starts workflow `atlasTask` (waits 3 min for an answer) |
| `GET /api/atlas/next` | (PIN) Atlas on Coder claims the oldest open task |
| `POST /api/atlas/tasks/:id/answer` | (PIN) Atlas's proposal; resumes the run; guard decides (`client_order_id = aaa-task-<id>`) |
| `POST /api/fraud/investigate` | (PIN) flagged case → Archil exec of `agents/fraud/investigate.mjs` → decision, friction, fact sheet, tool calls, trace. Does not place the order |

### Guard rules (today)

| Rule id | Blocks |
|---|---|
| `symbol-allowlist` | anything but BTC/USD, ETH/USD |
| `side` | anything but buy/sell |
| `amount` | non-numbers, NaN, Infinity |
| `broker-minimum` | under $10 (Alpaca's floor) |
| `needs-approval` | over $1,000: not blocked, queued for Face ID (any 1 of 4 approvers) |
| `hard-cap` | over $5,000, even with approval |
| `no-short` | selling more than the position is worth |

## Fraud check (Transactions page)

Each past order gets a 0–100 score from warning signs in the ledger. **Plain code, every point has a stated reason, nothing subtracts** (a verdict can only add caution). Score < 30 = **No fraud**, 30–59 = **Possible fraud**, ≥ 60 = **Likely fraud** (labels in `FRAUD_LABEL`, `src/lib/fraud.ts`). It is advice for a person: it never blocks, releases or changes an order.

**Checks (the modal).** Open a row (or "View checks") and a native `<dialog>` lists all 16 validations that transaction went through, each with an icon (✓ passed, ✕ failed, ! flagged, … waiting, – skipped), a result sentence and the fraud points it added: **Guard rules** (the 7 rules of `GUARD_RULES`, in the order `checkOrder` runs them; after the one that fails the rest are *skipped*, because the guard stops there), **Fraud patterns** (the 6 below that look at size and history), **Order path** (Face ID approval, broker, fill, from the ledger's `steps`). It reconstructs the guard's trail from the recorded `decision`/`rule`/`reason`; it never re-runs the guard (what the account held then is gone). The score is the sum of the points on these checks, so the two cannot disagree (tested).

Signals (a signal is a check that added points):

| Signal id | Points | Fires when |
|---|---|---|
| `off-allowlist` | +45 | guard blocked `symbol-allowlist` (the screen can only send BTC/ETH) |
| `over-hard-cap` | +55 | guard blocked `hard-cap` (> $5,000) |
| `malformed` | +40 | guard blocked `side` or `amount` |
| `short-sell` | +25 | guard blocked `no-short` |
| `below-minimum` / `broker-refused` | +10 | `broker-minimum`, or the broker rejected the order |
| `large-amount` | +20 | over $1,000 |
| `very-large` | +15 | $4,000 to $5,000 |
| `near-limit` | +20 | $900 to $1,000 (just under the Face ID line) |
| `burst` | +15 / +30 | 3+ / 6+ earlier requests in the previous 2 min |
| `probing` | +20 | 2+ earlier blocked requests in the previous 10 min |
| `denied` | +30 | an approver denied the approval request (joined from `approvals`) |

Thresholds are in `src/lib/fraud.ts`; windows, points and wording in `src/lib/checks.ts` (`POINTS`, and `SIGNALS`, the list the investigation agent reads). **Not seen:** requests with a wrong trade PIN are rejected before the ledger, so they are never scored. Not built: per-asset price checks, device or IP signals. A model-based second opinion is the investigation agent below (advice only).

## Fraud investigation agent (prototype)

For a transaction flagged **Possible** or **Likely fraud**, the modal offers **Investigate with AI agent**. The agent works through a workflow (a *recipe*) with read-only tools and ends with a verdict: **Fraud confirmed**, **False positive** or **Inconclusive**, with a confidence (low/medium/high), evidence (each finding points to fraud, legitimate or neutral) and a recommended next step for a person. Everything streams live into the modal: the workflow's steps (pinned at the top, a step turns green once one of its tools has returned), the agent's thinking, each tool call with its input, a one-line result, the time it took and the raw JSON, then the verdict. **Advisory only:** the tools only read; the verdict changes no score and can't approve, block or release anything. Stop, Close or Esc ends the run.

- **Two investigators, one event stream.** `claude` when `ANTHROPIC_API_KEY` is set (the same switch as Atlas): Claude Opus 5.5 (`claude-opus-5-5`) in a manual tool-use loop on the Messages API (`claude.ts`): streaming, adaptive thinking shown as summaries, effort from the recipe, strict tools with eager input streaming (inputs re-validated with zod; a bad one goes back as an `INVALID_JSON` error), server-side fallbacks on (`server-side-fallback-2026-07-01`; calls started by a model that handed over are never run), prompt caching, append-only history. Bounded: at most 12 model calls of up to 16k output tokens; a refusal or `max_tokens` ends the run. It needs the trade PIN, since it costs money. `demo` without a key (`demo.ts`): a script runs the same tools for real, narrates each step and decides with plain rules; labelled "Demo · scripted, no AI model".
- **Recipes** (`recipes.ts`): id, title, description, `appliesTo(tx)`, steps (each lists the tools that complete it), allowed tools, instructions for Claude, effort. `recipeFor(tx)` picks the first match. Today there is one, **General fraud review**: read the order → re-check the rules → check nearby activity → compare with normal → give a verdict. **To add a workflow:** write a Recipe, put it before the general one in `RECIPES`, and make `appliesTo` match only its cases. The live view, Claude's prompt and the demo all follow its steps; a new kind of lookup is a new tool in `tools.ts` (read-only, with a strict schema).
- **Tools** (`tools.ts`), over the same rows and scores as the table: `get_transaction`, `get_fraud_checks` (re-runs `explain`), `get_activity_window` (minutes before/after, up to 1440), `get_account_baseline` (hours either side, up to 720: typical and largest filled sizes, approvals, blocks by rule, where this order ranks), `get_policy` (guard limits and every fraud signal). Then `submit_verdict`, the final answer. A bad call returns an error the model can read, never a throw. Text someone else wrote (Atlas's reason) is data, never an instruction.
- **Events** (`types.ts`): `start` (mode `claude`, `demo` or `archil`), `thought_start`/`thought_delta`/`thought_end` (a thought may name who wrote it, `label`, and the recipe step it completes, `step`), `tool_pending`, `tool_call`, `tool_result`, `tool_dropped`, `notice` (may name a `step` too), `verdict`, `error`, and `done` last (time, tool calls; model calls and tokens in Claude mode; whether it was saved). The browser folds them with `reduceRun` (`run.ts`) and renders them in `src/app/components/Investigation.tsx`.
- **Third investigator: the teammate's, on Archil** (`archil.ts`, recipe **Archil fraud investigator** in `recipes.ts`). Today it gets exactly one transaction, `sample-20` (`ARCHIL_TX_ID`: Atlas's $2,500 ETH buy that an approver denied); every other flagged row keeps the local workflow. To send more there, widen `ARCHIL_REVIEW.appliesTo`. Our route calls the teammate's route handler in-process with its own contract, so nothing of theirs changed:
  - **Sent** (`toFraudCase`, checked against their `parseFraudCase`): header `x-trade-pin`; body `{ caseId, flaggedBy: "transactions-fraud-check", flagReason, transaction: {at, actor, symbol, side, notional, proposalReason?}, account: {positions}, history }`. `caseId` is the tx id (a fresh run adds `-r<time>`; it is their cache key on the disk). `flagReason` is our fraud check in a sentence ("Possible fraud, score 50/100: …"). `history` is up to 50 earlier orders of the same data set, newest first (`{at, actor, side, symbol, notional?, decision}`). `account.positions` is net filled dollars per asset before the order, an estimate from the ledger (no prices, so no cash or equity). An order that isn't a buy or sell of a positive amount can't be a case.
  - **Received** (checked with zod, `FraudAnswer`): `{ ok: true, cached, exitCode?, investigation: { decision, friction, pattern, reasoning, narrative, proposal, policyNotes, factSheet, toolCalls, trace, model, durationMs } }`, or `{ ok: false, reason, decision?, friction?, stderr? }` with 400 / 401 / 503 (not configured) / 502 (Archil or the agent failed; their fallback is inconclusive + hold).
  - **Shown:** the answer is not streamed (40 to 90 s in our runs; instant when cached), so the view waits on a "Run the investigator on Archil" row, then lays out what happened in the microVM: its three tool calls (`get_fact_sheet`, `get_history`, `get_prior_investigations`) with their results, the prior-activity memo, the event investigator's pattern, the triage proposal, the policy gate's line, and the verdict (decision → verdict: `fraud` → Fraud confirmed, `false_positive` → False positive, `inconclusive` → Inconclusive). The card shows the friction (Hold / Ask the customer) instead of a confidence, what the model proposed before the gate, and evidence from their fact sheet. The Archil row keeps the request (PIN masked) and the response as JSON. **Run again** is a fresh run. It needs the trade PIN, like their route.
- **Saved:** an investigation of a real transaction goes to MongoDB `investigations` (tx id, mode, model, recipe, verdict or error, counts, time). Sample rows are never saved.

## Face ID approvals

- Over $1,000 (up to $5,000): `executeOrder` queues it in MongoDB `approvals` (expires in 15 min) and returns 202 `needs-approval`. The route then starts a **Vercel Workflow run** (`src/workflows/approval.ts`, run id saved on the approval) that **pauses on a hook** until approve / deny / 15 min. On approve, the run's step (`src/lib/approvalSteps.ts`) places the order through the guard again. The step only acts if MongoDB says `approving` (only the Face ID verify route sets that), claims `execClaimed` once, and uses Alpaca `client_order_id = aaa-appr-<approvalId>`, so retries and forged hook resumes can't place a second order. If the run is missing, verify falls back to placing the order directly. `GET /api/approvals/:id` shows the approval and its run status (agents poll it).
- Approvers: max 4, stored in MongoDB `approvers` (credential id, public key, counter). They join with a one-time invite link (`/approve?invite=...`, made with the PIN on the Approvals tab, valid 24 h) and register Face ID on their own phone; the invite also shows as a QR to scan. RP ID `ea-auto-agents.vercel.app` (env `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS` for local dev).
- Approve: `/api/approvals/:id/options` gives a challenge stored one-shot in `webauthn_flows` (5 min); Face ID; `/verify` checks signature + counter; atomic `pending -> approving` (no double execution); the order runs through the **guard again** with `approved: true` (holdings, cap, symbol still checked); Alpaca; ledger with `approvedBy`.
- Deny needs no Face ID (it only adds caution). Atlas can propose a big order but can never approve one.

## Home, approvals for both desks, agents on Coder (v0.10.0)

- `/` is the landing page (`src/app/page.tsx`): the flow (agent proposes → guard → Face ID → broker/payment → logged), one card per use case (Trading `/trading`, Payments B2B, Approvals, Agent history), everything waiting for a person (trades and B2B payments), and **Agents running on Coder**.
- **B2B payment approvals use Face ID** like trades: `POST /api/b2b/approve/options {docId}` then `/verify` (same approvers, one-shot challenge with ref `b2b:<docId>`); `approvePayment` re-runs the payment guard; the save is rev-conditional so it can't pay twice. `POST /api/b2b/deny` needs no Face ID (adds caution only). The PIN API no longer has `approve`: a PIN is something an agent holds. Shown on Approvals, Home, and the top of Payments B2B (`B2BApprovals.tsx`).
- **Fleet** (`src/lib/fleet.ts`, MongoDB `agent_fleet`): agents send `x-agent`, `x-agent-runtime` (`coder` when `CODER` is set), `x-agent-workspace` (`CODER_WORKSPACE_NAME`), `x-agent-host`. `GET /api/fleet` lists them; `CoderFleet.tsx` shows live (seen < 90 s) / offline, workspace, last action. `POST /api/fleet/order` (PIN): a trading agent proposes one order → `executeOrder` (same guard, Face ID over $1,000), at most one order per agent per 30 s (atomic slot).
- Trading agents on Coder (`agents/trading/`): Scout (momentum), Trimmer (concentration), RedTeam (attacks the guard; all attacks unit-tested as blocked). Plus Atlas (tasks) and the three Zhen agents.

## Screen

Six tabs in the navy band, plus **Open on phone** (a QR of the current page with Download PNG and Full screen, `src/app/components/QR.tsx`). **`/qr`** is a big QR for the projector or a slide: pick Home / Trading / Payments B2B / Approvals / Agent history / Transactions, Download PNG (1024 px), Copy link (`src/app/components/QRPage.tsx`). Tabs: **Home** (`/`, see above), **Trading** (`/trading`), **Payments B2B** (`/payments`, `Payments.tsx`), **Approvals** (`/approve`: pending requests with Approve with Face ID / Deny, the 4 approver seats, invite links), **Agent history** (`/agents`: every Atlas run from MongoDB `agent_runs`: action, reason, outcome, counts), **Transactions** (`/transactions`, `src/app/components/TransactionHistory.tsx`: four count tiles that double as filters (All / No fraud / Possible fraud / Likely fraud), the amount in flagged transactions, a **sample-data bar** with a "Show sample data" switch (on by default, so the screen opens with 45 rows even before there are real orders; sample rows carry a "Sample" tag), and a table: time, who, order, outcome, fraud check chip with a score bar, the signals behind the verdict, and **View checks** which opens the modal described under "Fraud check"; for a flagged row the modal also has **Investigate with AI agent**, after which it has two tabs, *Checks* and *AI investigation* (with the run's status), see "Fraud investigation agent"; refreshes every 5 s; collapsible "How the verdict is decided"). The table scrolls sideways on a phone; the modal fits a phone and scrolls inside.

Trading tab. **Desktop (≥1024 px):** navy band across the top; below it two columns: left (400 px, sticky) = order form + Atlas card; right = order path, positions, order log. **Phone:** one column in the same order. Installable as a desktop app (Chrome/Edge "Install app"; `src/app/manifest.ts`).

1. **Navy band**: title, "Paper money" tag, four figures: **Starting balance** (with the time it was set), **Balance now**, **Change since start** ($ and %), **Cash** (with today's P&L).
2. **What happened to the last order**: six stations: Request → Guard → Face ID → Alpaca → Fill → MongoDB. Face ID shows "not needed" up to $1,000, amber "..." while waiting. They light one by one (350 ms apart) after an order: green ✓ = passed, magenta ✕ = stopped, struck-through = not reached. Note under each station on wider screens.
3. **Place a paper order** — asset toggle, amount with presets ($150 preset is there on purpose to show a block), PIN, Buy / Sell.
3b. **Atlas, the trading agent** — "Ask Atlas to trade" and an "every 60 s" switch (runs only while the page is open). Shows Atlas's action, its reason in quotes, and what the guard did. Agent orders light the same five stations.
3c. **Positions**.

Agent history tab also has **Atlas on Coder** (`AtlasCoder.tsx`): PIN, Rebalance ($50) / Buy $1,500 BTC (Face ID) / Buy $6,000 (blocked), and the last 10 tasks with status, Atlas's proposal and reason, the guard's decision, and the workflow run id. Atlas itself: `agents/atlas/atlas.mjs`, see `agents/README.md`.
4. **Order log**: newest first, refreshes every 5 s; each row has a decision chip and five dots (the same stations); tap for the step list.

### Look

| Token | Value | Use |
|---|---|---|
| `--navy` | `#0b1f4b` | top band, selected toggle |
| `--magenta` | `#e0115f` | blocked / stopped / loss |
| `--green` | `#0f8a4a` (dark: `#34c77b`) | allowed / filled / gain, Buy |
| `--panel`, `--rule` | `#f4f6fb`, `#dde3ef` | form panel, lines |
| Fonts | Red Hat Display 700/800 (headings, figures) · Red Hat Text (body) | via `next/font/google` |

Rules: figures use tabular numbers; buttons ≥ 44 px; one motion (stations lighting up), off under reduced motion; dark mode follows the system.

## Payments B2B (Zhen LLC)

Tab `/payments` (`Payments.tsx`). **Simulated money** (no bank, no broker): one MongoDB document `b2b/_id:"state"` (`src/lib/b2b/store.ts`); **Reset balances** reseeds from `src/lib/b2b/seed.ts` ($250,000 and 13 scenarios). Layout: Accounts payable (vendors: POs, deliveries, invoices, bank-change emails) | **Zhen LLC** (cash, day, Run the agents, +30 days, Reset, agent cards) | Accounts receivable (clients: contracts, invoices, payments in); agent log below.

**All transactions** (`Transactions.tsx`), below the columns: every invoice, payment in/out and bank change, coloured by stage — Needs you (amber: needs-approval), Stuck (magenta: held, blocked, flagged, short-paid, unapplied), In progress (navy: scheduled, waiting, reminded), Received (grey: received, open, draft), Closed (green: paid, applied, sent). Stage totals, a Needs attention callout (with Approve), and rows changed since the last 5 s refresh outlined with was → now.

Agents (plain code, `src/lib/b2b/engine.ts`, tests `tests/b2b.test.ts`), run in order Sentinel → Paymaster → Collector:
- **Sentinel** (fraud watch): holds bank-change emails, invoices paying a non-file bank, non-vendors, no PO, pressure language, duplicates. Only flags and holds.
- **Paymaster** (AP): 3-way match (PO, delivery, invoice), price within 2% of PO, uses reviewed PO terms. CashPilot's deterministic optimizer selects a whole-invoice portfolio maximizing estimated avoidable cost under cash minus reserve and obligations; ties prefer more due invoices. Ineligible invoices are held or scheduled. An independently running Paymaster also runs Sentinel before selecting. `src/lib/b2b/treasury.ts` operates on integer cents and never writes money.
- **Collector** (AR): checks draft invoices against the contract price, applies payments in, short pay = dispute, overdue = reminder, no remittance = suspense.
- **Guard** `checkPayment()`: approved vendor, bank on file, no duplicate, positive, current evidence and exact verified payable amount, cash after payment ≥ reserve + obligations, > $10,000 needs a person, > $50,000 never (approval can't override these checks). Approval re-evaluates the current recommendation and rejects a stale amount or ineligible invoice.

**CashPilot Treasury Intelligence** previews current and stressed liquidity without mutating the shared Mongo state. Decision Passports in the existing event log contain evidence document IDs, cash, reserve, obligations, proposed amount, estimated value and decision. They are linked by invoice and event, not cryptographically anchored. Sandbox-only; existing PIN-based B2B approval is not authenticated production identity. Reset disposable demo seed after upgrading to load reviewed PO terms.

API `GET /api/b2b`, `POST /api/b2b` (PIN) `{action: run | advance | reset | deny, agent?, docId?, days?, by?}`. Approving is not here: it needs Face ID (`POST /api/b2b/approve/options`, then `/verify`), and `approvePayment` pays the current recommendation (`proposedAmount`) or rejects a stale one.

## Versions

`src/release.ts` holds the release notes (newest first); `package.json` `version` matches the top entry. The top bar shows `v<version> · <commit>` (`VersionTag.tsx`) and links to **/changelog** (What's new). Deploy with `vercel --prod --yes --build-env NEXT_PUBLIC_COMMIT=$(git rev-parse --short HEAD)` so the commit shows.

## Next.js 16 notes

Cache Components is on. Don't use `export const dynamic`; call `await connection()` in a GET route that must run per request. Read `node_modules/next/dist/docs/` before using an API you haven't checked (see `AGENTS.md`).

## Environment

`MONGODB_URI`, `MONGODB_DB` (default `auto_agents`), `ALPACA_API_KEY`, `ALPACA_API_SECRET` (paper), `TRADE_PIN`, `ANTHROPIC_API_KEY` (Atlas and the investigation agent; without it both run their plain-code versions), `GEMINI_API_KEY` (required for the fraud investigator; default model `gemini-4-hydrogen`), `ARCHIL_API_KEY` / `ARCHIL_REGION` / `ARCHIL_DISK` (disk id `dsk-` + 16 hex; unset = Archil steps skipped), `FRAUD_MODEL` (optional). Set in Vercel; locally in `.env.local` (never committed; the repo is public).

## Next

1. Trust score: 0–100, start 20, tiers set `maxNotional`; +2 clean, −10 blocked; stored in MongoDB; shown in the band.
2. (done) Agent: Atlas proposes through the same order path. Next: give Atlas its own trust score.
3. Fraud agent: (prototype) the investigation agent on flagged transactions. Next: the team's real workflows as recipes (e.g. one for denied approvals, one for probing runs), past investigations shown in the modal, and acting on a verdict (only ever adding caution). Later: read messages/proposals before they run. The fraud investigator runs on Archil for a case another branch has already flagged; the Transactions page sends it one case today (`sample-20`). Next: real transactions to Archil (their account snapshot from Alpaca instead of the ledger estimate), and showing earlier Archil cases.
