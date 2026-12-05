# Design — Auto Agents Authority

Agentic Finance Hack, New York, 2026-12-05. Live: https://ea-auto-agents.vercel.app

Keep this file true. Anyone (person or agent) changing the app reads it first and updates it in the same commit.

## What it is

Agents that act on money by themselves, inside limits enforced in code. The model may propose; plain code (the guard) decides; every decision is logged.

- **Core (kept): trust score.** An agent's authority (its order cap) widens with a clean record and narrows fast after a bad action. *Not built yet; next slice.*
- **Second use case (forming): fraud agent.** Watches messages and proposed actions for fraud signs. It may only add caution (flag, hold, cut trust), never approve or loosen.

Paper money only: Alpaca paper, BTC/USD and ETH/USD. The trading host is a constant in code (`src/lib/alpaca.ts`); no setting can point it at a live account.

## Architecture

```
Browser (TradePanel)
   │  POST /api/orders {symbol, side, notional}  + header x-trade-pin
   ▼
Next.js route (src/app/api/orders/route.ts)
   1 request ─► 2 guard (src/lib/guard.ts, plain code, unit-tested)
                     │ blocked ─► log + return rule/reason
                     ▼ allowed
                3 broker: Alpaca paper market order (client_order_id = aaa-<uuid>)
                4 fill: re-read order after ~400 ms
                5 logged: MongoDB "orders" (decision + every step with timestamps)
```

| Piece | File | Notes |
|---|---|---|
| Guard | `src/lib/guard.ts` | Pure function `checkOrder()`. No model, no I/O. Tests in `tests/guard.test.ts`. |
| Alpaca client | `src/lib/alpaca.ts` | Paper host constant. Crypto: market, `gtc`; $10 broker minimum; fee 0.25% taken in kind. |
| Ledger | `src/lib/ledger.ts` | MongoDB `orders`: one document per request, with `steps[]`. |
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
| `POST /api/baseline` | reset starting balance to now (PIN) |

### Guard rules (today)

| Rule id | Blocks |
|---|---|
| `symbol-allowlist` | anything but BTC/USD, ETH/USD |
| `side` | anything but buy/sell |
| `amount` | non-numbers, NaN, Infinity |
| `broker-minimum` | under $10 (Alpaca's floor) |
| `max-order-size` | over $100 (trust score will set this per tier) |
| `no-short` | selling more than the position is worth |

## Screen

One page, top to bottom (phone: same order, stacked):

1. **Navy band**: title, "Paper money" tag, four figures: **Starting balance** (with the time it was set), **Balance now**, **Change since start** ($ and %), **Cash** (with today's P&L).
2. **What happened to the last order**: five stations in a row: Request → Guard → Alpaca → Fill → MongoDB. They light one by one (350 ms apart) after an order: green ✓ = passed, magenta ✕ = stopped, struck-through = not reached. Note under each station on wider screens.
3. **Place a paper order** (left) — asset toggle, amount with presets ($150 preset is there on purpose to show a block), PIN, Buy / Sell — and **Positions** (right).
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

## Next.js 16 notes

Cache Components is on. Don't use `export const dynamic`; call `await connection()` in a GET route that must run per request. Read `node_modules/next/dist/docs/` before using an API you haven't checked (see `AGENTS.md`).

## Environment

`MONGODB_URI`, `MONGODB_DB` (default `auto_agents`), `ALPACA_API_KEY`, `ALPACA_API_SECRET` (paper), `TRADE_PIN`. Set in Vercel; locally in `.env.local` (never committed; the repo is public).

## Next

1. Trust score: 0–100, start 20, tiers set `maxNotional`; +2 clean, −10 blocked; stored in MongoDB; shown in the band.
2. Agent loop: a model proposes orders through the same `/api/orders` path.
3. Fraud agent (if chosen): reads messages/proposals, can only add caution.
