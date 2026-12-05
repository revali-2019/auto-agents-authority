# Auto Agents Authority

Agentic Finance Hack (tokens&, New York, 2026-12-05). Next.js app, deployed on Vercel at https://ea-auto-agents.vercel.app.

Paper money only. No real funds, no real broker keys.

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
