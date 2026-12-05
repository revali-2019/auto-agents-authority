# Auto Agents Authority

Agentic Finance Hack (tokens&, New York, 2026-12-05). Next.js app, deployed on Vercel at https://ea-auto-agents.vercel.app.

Paper money only. No real funds, no real broker keys.

Version and release notes: the app's top bar (`v…`) links to **What's new** (`/changelog`); source in `src/release.ts`. Agent spec (role, rules, prompt): [`AGENTS.md`](AGENTS.md).

## How it works

Agents act on paper money by themselves, inside limits enforced in code. The agent may only **propose**; a plain-code guard **decides**; every step is **logged**. These diagrams are kept up to date as the app grows (see `design.md` for the detail).

### Who does what

```mermaid
flowchart LR
  P["Person<br/>(Trading tab)"] -->|"POST /api/orders"| X
  A["Atlas agent<br/>(built-in rules)"] -->|"POST /api/agent/run<br/>proposes ONE trade"| X
  C["Atlas on Coder<br/>(agents/atlas)"] -->|"claims a task, answers<br/>via a Vercel Workflow run"| X
  X["executeOrder()<br/>the one path for every order"] --> G{"Guard<br/>plain code, unit-tested"}
  G -->|allowed| B["Alpaca paper<br/>BTC/USD, ETH/USD"]
  G -->|"over $1,000"| Q["Approvals queue<br/>(MongoDB)"]
  Q --> W["Vercel Workflow run<br/>pauses until Face ID,<br/>deny, or 15 min"]
  F["Approver's phone<br/>Face ID"] -->|"verified, then resume"| W
  W -->|"guard again"| B
  G -->|blocked| L
  B --> L[("MongoDB<br/>orders, agent_runs")]
  L --> UI["Order log + Agent history"]
```

### What happens to one order

```mermaid
flowchart TD
  R["Request: symbol, side, $ amount<br/>from a person or Atlas (PIN required)"] --> G1{"Allowed coin?<br/>BTC/USD or ETH/USD"}
  G1 -->|no| BLK["Blocked: logged with the rule that stopped it"]
  G1 -->|yes| G2{"Amount"}
  G2 -->|"under $10"| BLK
  G2 -->|"over $5,000"| BLK
  G2 -->|"$10 to $1,000"| G3{"Selling more<br/>than held?"}
  G2 -->|"$1,000 to $5,000"| AP["Wait for Face ID<br/>1 of 4 approvers, 15 min"]
  AP -->|denied or expired| BLK
  AP -->|approved| G3
  G3 -->|yes| BLK
  G3 -->|no| ALP["Alpaca paper market order"]
  ALP --> FILL["Fill checked"]
  FILL --> LOG[("MongoDB ledger:<br/>decision + every step")]
  BLK --> LOG
```

### Face ID approval (over $1,000)

```mermaid
sequenceDiagram
  participant Req as Person or Atlas
  participant App as executeOrder + guard
  participant DB as MongoDB
  participant WF as Vercel Workflow run
  participant Ph as Approver's phone
  participant Alp as Alpaca paper
  Req->>App: order $2,500 BTC
  App->>DB: queue approval (expires 15 min)
  App->>WF: start workflow run (pauses on a hook)
  App-->>Req: 202 needs approval + run id
  Ph->>App: open Approvals tab, tap Approve
  App->>Ph: one-time challenge
  Ph->>App: Face ID signature
  App->>App: check signature + counter, lock request (no double run)
  App->>WF: resume the run
  WF->>WF: guard again (coin, cap, holdings)
  WF->>Alp: market order (one fixed id per approval)
  WF->>DB: ledger entry with approvedBy
```

Atlas can propose a big order but can never approve one. Deny needs no Face ID, because it only adds caution.

Agents and the trade-task flow (Atlas on Coder + Vercel Workflow): see [`agents/README.md`](agents/README.md).

### Coming next

```mermaid
flowchart LR
  T["Trust score 0-100<br/>start 20, +2 clean, -10 blocked"] -.->|sets each agent's auto limit| G{"Guard"}
  FW["Fraud Watch<br/>can only flag, hold, cut trust"] -.->|adds caution| G
  RT["Red Team button<br/>fires attacks at the guard"] -.-> G
```

Dotted = planned, not built yet.

## Payments B2B (Zhen LLC)

### CashPilot treasury integration

This branch ports CashPilot's constrained whole-invoice selection and evidence-linked decisions into the native Next.js B2B engine. There is one sandbox ledger, and the existing Sentinel and Guard retain final authority. The reviewed synthetic POs supply loss estimates and discount terms; these are illustrative, not realized savings or a live LLM evaluation.

```mermaid
flowchart TD
  A["AP invoices / POs / receipts"] --> B["Sentinel and evidence checks"]
  B --> C["CashPilot exact portfolio selection"]
  D["Cash, reserve and obligations"] --> C
  C --> E["Guard rechecks evidence and liquidity"]
  E --> F["Human approval when required"]
  F --> G["Sandbox ledger"]
  C --> H["Decision Passport"]
  G --> H
```

Reset balances (only in an agreed disposable demo) to load the reviewed PO fixtures. Before running agents, open Treasury Intelligence and compare current cash, $25,000 liquidity stress, and $25,000 plus $4,000 payroll. Scenario previews never change the shared ledger. The exact subset search handles up to 18 eligible invoices; larger cases fail closed and would need CashPilot's original MILP service. The decision passport is an evidence-linked structured event, not the original Python hash-chained audit or authenticated approval system.

The **Payments B2B** tab simulates a company's payables and receivables with simulated money: Zhen LLC in the middle, vendors on the left, clients on the right. Press **Run the agents**: **Sentinel** holds fraud (a "we changed our bank" email, a duplicate invoice, a non-vendor), **Paymaster** pays what is matched and due (and takes a 2% early-pay discount), **Collector** applies incoming payments, disputes a short pay, reminds an overdue client and stops an invoice below the contract price. Over $10,000 waits for **Approve payment**; **+30 days** pays scheduled invoices; **Reset balances** starts over. Agent spec: [`AGENTS.md`](AGENTS.md#payments-b2b-agents-zhen-llc-simulated-money).

**Run the three payment agents on Coder** (each its own process; same workspace and PIN as Atlas):

```bash
cd ~/auto-agents-authority && git pull
./agents/atlas/atlas.sh setup      # only if you haven't saved the PIN yet
./agents/zhen/zhen.sh start        # Sentinel (every 5 s), Paymaster (8 s), Collector (10 s)
./agents/zhen/zhen.sh logs         # all three logs together
```

Then on the **Payments B2B** tab press **Reset balances** and watch the agents pick up the scenarios by themselves. `status`, `stop`, `restart` also work.

## Run all the agents on Coder

In the Coder workspace terminal (after `./agents/atlas/atlas.sh setup` once):

```bash
cd ~/auto-agents-authority && git pull
./agents/trading/trading.sh start   # Scout (momentum), Trimmer (risk), RedTeam (attacks the guard)
./agents/zhen/zhen.sh start         # Sentinel, Paymaster, Collector (Payments B2B)
./agents/atlas/atlas.sh start       # Atlas (trade tasks)
```

They show up live on Home, Trading and Payments B2B under **Agents running on Coder**. Approving anything big (trades over $1,000, payments over $10,000) needs Face ID; no agent can approve. Details: `agents/README.md`.

## Run Atlas (the trading agent) on Coder

Atlas runs in a Coder workspace and places our trades. It holds no broker or database keys: it claims a trade task from the app, proposes one order, and a Vercel Workflow run sends that through the guard (Face ID over $1,000). Details and the step-by-step diagram: [`agents/README.md`](agents/README.md).

**1. Open the workspace.** Go to https://coder.c1.workshop.cdr.dev, open **Workspaces**, then **IsItMe** (start it if it is stopped), then **Terminal** (or VS Code, then Terminal).

**2. Start Atlas with the script** (Node 18+, no packages needed):

```bash
git clone -b transactions https://github.com/revali-2019/auto-agents-authority
cd auto-agents-authority
./agents/atlas/atlas.sh setup     # asks for the trade PIN once (hidden), saves it to ~/.atlas.env
./agents/atlas/atlas.sh start     # runs Atlas in the background
./agents/atlas/atlas.sh logs      # watch it (Ctrl-C stops watching, Atlas keeps running)
```

Other commands: `status`, `stop`, `restart`, `update` (git pull, then restart), `run` (in the foreground).

Or by hand:

```bash
git clone -b transactions https://github.com/revali-2019/auto-agents-authority
cd auto-agents-authority
export APP_URL=https://ea-auto-agents.vercel.app
read -s -p "Trade PIN: " TRADE_PIN; export TRADE_PIN; echo
node agents/atlas/atlas.mjs
```

It prints `Atlas on Coder -> https://ea-auto-agents.vercel.app. Waiting for trade tasks every 3s.`

To keep it running after the terminal closes:

```bash
nohup node agents/atlas/atlas.mjs > atlas.log 2>&1 &
tail -f atlas.log
```

**3. Give Atlas a task.** In the app, open the **Agent history** tab. On the **Atlas on Coder** card, enter the PIN once, then press one of:

| Button | What you should see |
|---|---|
| Rebalance ($50) | Atlas buys $50 of the lower of BTC and ETH, so the guard allows it and it fills |
| Buy $1,500 BTC (Face ID) | Needs approval: approve on the **Approvals** tab with Face ID, and the workflow places it |
| Buy $6,000 (blocked) | Blocked by `hard-cap`, and logged |

**4. Watch it.**
- **Coder terminal:** `task … claimed`, then `proposing: …`, then `sent; workflow run wrun_… takes it through the guard`.
- **App card:** status goes from *waiting for Atlas on Coder* to *Atlas is deciding*, *guard is deciding*, then the decision.
- **Vercel:** the project's **Workflows** page shows each run, with its pause and resume.

Stop Atlas with Ctrl-C (or `pkill -f atlas.mjs`).

**Optional: let Coder's AI start it.** In Coder **Agents** (the chat), ask: *"In my workspace IsItMe, in ~/auto-agents-authority, start `node agents/atlas/atlas.mjs` in the background with nohup, logging to atlas.log, then show me the last lines of atlas.log."* Set `TRADE_PIN` in the workspace first; don't type the PIN into the chat.

## Run locally

```bash
npm install
cp .env.example .env.local   # fill MONGODB_URI
npm run dev                  # http://localhost:3000
npm test
```

`GET /api/health` reports whether MongoDB is configured and reachable.

## Environment

| Name | What |
|---|---|
| `MONGODB_URI` | Atlas connection string (set in Vercel; never commit it) |
| `MONGODB_DB` | Database name, default `auto_agents` |
| `ALPACA_API_KEY`, `ALPACA_API_SECRET` | Alpaca **paper** keys (the host is fixed to paper in code) |
| `TRADE_PIN` | PIN needed to place orders; trading is closed without it |
| `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS` | Face ID (passkeys) domain; origins for local dev |
| `ANTHROPIC_API_KEY` | Optional. Not set: Atlas uses built-in rules |
| `ARCHIL_API_KEY`, `ARCHIL_REGION`, `ARCHIL_DISK` | Optional. A partner's Archil account: shared agent journal disk + sandbox for the Red Team agent. Not set: Archil steps are skipped |
