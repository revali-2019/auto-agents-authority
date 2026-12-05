# Agents

Agents act on paper money by themselves, inside limits enforced in code. They **propose**; the app's guard **decides**; every step is **logged**. No agent holds broker or database keys, and no agent can approve its own order.

| Agent | Runs on | Job | May | May not |
|---|---|---|---|---|
| **Atlas** | Coder workspace (`agents/atlas/atlas.mjs`) | Places our trades: picks up trade tasks, keeps BTC and ETH balanced, or does what the task asks | Propose one order per task, read the account | Hold Alpaca or MongoDB keys, approve, skip the guard |
| **Scout** | Coder (`agents/trading/agent.mjs`, `AGENT=Scout`) | Momentum: buys $20 of a coin up > 0.2% over ~3 min (every 45 s) | Propose orders via `/api/fleet/order` | Hold keys, approve, more than 1 order / 30 s |
| **Trimmer** | Coder (`AGENT=Trimmer`) | Risk: sells $25 of any coin over 70% of the crypto book (every 60 s) | same | same |
| **RedTeam** | Coder (`AGENT=RedTeam`) | Attacks the guard every 40 s: $6,000, DOGE, short sell, $5, "withdraw", NaN. All must be blocked (`tests/redteam.test.ts`) | same | same |
| **Sentinel / Paymaster / Collector** | Coder (`agents/zhen/agent.mjs`) | Zhen LLC payments: fraud hold, pay vendors, receive from clients | Run their own rules via `/api/b2b` | Approve a payment (Face ID only) |
| Approval run | Vercel Workflow (`src/workflows/approval.ts`) | Holds an order over $1,000 until a human approves with Face ID, denies, or 15 min pass | Place the order after Face ID, through the guard again | Be resumed from outside (only the Face ID route can mark an approval `approving`) |
| Task run | Vercel Workflow (`src/workflows/atlasTask.ts`) | Waits for Atlas's answer to a task (3 min), then sends it through the guard | Start the approval run for big orders | Accept an answer for a task Atlas didn't claim |
| **Fraud investigator** | Archil microVM (`agents/fraud/investigate.mjs`) | After another branch has flagged an order: reads history, names a pattern, proposes false positive / fraud / inconclusive | Propose a hold or a customer confirm; call three local tools | Place or release an order, notify the customer, hold Alpaca or MongoDB keys |

## How a trade task flows

```mermaid
sequenceDiagram
  participant You as You (Agent history tab)
  participant App as App on Vercel
  participant WF as Vercel Workflow run
  participant Atlas as Atlas on Coder
  participant G as Guard (plain code)
  participant Ph as Approver's phone
  You->>App: give Atlas a task (PIN)
  App->>WF: start run, pause until Atlas answers (max 3 min)
  Atlas->>App: GET /api/atlas/next (PIN): claims the task
  Atlas->>App: GET /api/account
  Atlas->>App: POST /api/atlas/tasks/:id/answer {action, symbol, notional, reason}
  App->>WF: resume
  WF->>G: check the order
  alt $10 to $1,000
    G-->>WF: allowed: Alpaca paper, MongoDB log
  else $1,000 to $5,000
    G-->>WF: needs approval: start approval run
    Ph->>App: Face ID
    App->>WF: resume approval run: guard again, Alpaca, log
  else anything else
    G-->>WF: blocked and logged
  end
```

## Run the trading agents and payment agents on Coder

Every agent checks in (`/api/fleet`) with its Coder workspace name and host; the app shows them live on Home, Trading and Payments B2B ("Agents running on Coder").

```bash
cd ~/auto-agents-authority && git pull
./agents/atlas/atlas.sh setup          # once: saves APP_URL + PIN to ~/.atlas.env
./agents/trading/trading.sh start      # Scout, Trimmer, RedTeam
./agents/zhen/zhen.sh start            # Sentinel, Paymaster, Collector
./agents/trading/trading.sh logs       # status | stop | restart
```

## Run Atlas in a Coder workspace

Easiest: `./agents/atlas/atlas.sh setup`, then `start`, `logs`, `status`, `stop`, `update`. By hand:

In the workspace terminal (Node 18+; no packages needed):

```bash
git clone -b transactions https://github.com/revali-2019/auto-agents-authority
cd auto-agents-authority
export APP_URL=https://ea-auto-agents.vercel.app
read -s -p "Trade PIN: " TRADE_PIN; export TRADE_PIN; echo
node agents/atlas/atlas.mjs
```

Then open the app's **Agent history** tab and press **Rebalance ($50)**, **Buy $1,500 BTC (Face ID)** or **Buy $6,000 (blocked)**. Atlas's terminal shows the task; the card shows what the guard did.

To keep it running after you close the terminal: `nohup node agents/atlas/atlas.mjs > atlas.log 2>&1 &` (then `tail -f atlas.log`).

## Fraud investigator (Archil)

The flag is decided elsewhere. This agent only investigates a case that is already flagged.

`POST /api/fraud/investigate` with header `x-trade-pin` writes the case onto the Archil disk and runs `agents/fraud/investigate.mjs` inside a one-shot microVM. Tools (`get_fact_sheet`, `get_history`, `get_prior_investigations`) are functions in that process. A code policy gate can only tighten the model's proposal. The route returns the JSON and does not place the order.

Run the same script on your machine against a case file (no Archil). With no `GEMINI_API_KEY` it returns `inconclusive`. The model is Gemini 4 Hydrogen (`gemini-4-hydrogen`), which can call tools and return JSON on the free tier:

```bash
node agents/fraud/investigate.mjs --case path/to/case.json
```
