// Release notes shown in the app (/changelog) and the version tag in the top bar.
// Every production deploy: add an entry at the top, bump package.json "version", and deploy with
//   vercel --prod --yes --build-env NEXT_PUBLIC_COMMIT=$(git rev-parse --short HEAD)
export type Release = { version: string; date: string; title: string; summary: string; changes: string[] };

export const RELEASES: Release[] = [
  {
    version: "0.10.0", date: "2026-12-05",
    title: "Home page, Face ID for B2B payments, more trading agents on Coder",
    summary: "A landing page shows the use cases, everything waiting for a person, and every agent running on Coder. B2B payments over $10,000 now need Face ID, the same as big trades (a PIN can no longer approve, because agents hold the PIN). Three new trading agents run on Coder: Scout, Trimmer and RedTeam.",
    changes: [
      "Home (/): flow, use-case cards, approvals for trades and payments, live Coder agents. Trading moved to /trading",
      "B2B approve with Face ID on Payments B2B, Approvals and Home; Deny without Face ID",
      "Agents running on Coder panel: live/offline, workspace, host, last action",
      "Scout (momentum), Trimmer (concentration risk), RedTeam (attacks the guard; all attacks unit-tested as blocked)",
      "Each Coder agent: at most one order per 30 s; same guard and Face ID limits as people",
    ],
  },
  {
    version: "0.9.1", date: "2026-12-05",
    title: "Payments B2B: all transactions in one colour-coded table",
    summary: "Every invoice and payment of Zhen LLC in one table, coloured by stage: Needs you (amber), Stuck (magenta), In progress (navy), Received (grey), Closed (green). A callout lists what needs attention with the reason, and rows that changed since the last refresh are outlined with was → now.",
    changes: [
      "Stage totals: count and dollars for each colour",
      "Needs attention callout with Approve button for payments over $10,000",
      "Each row: direction (we pay / we collect), party, amount, due day (late in red), status, last agent action and rule",
    ],
  },
  {
    version: "0.9.0", date: "2026-12-05",
    title: "Payments B2B: Zhen LLC with three payment agents",
    summary: "A new tab simulates a company's payables and receivables. Zhen LLC sits in the middle, vendors on the left, clients on the right. Paymaster decides when to pay, Collector decides how to receive, Sentinel holds anything that looks like fraud. A plain-code guard has the final word on every payment out. Simulated money; Reset brings it back to the start.",
    changes: [
      "13 scenarios: 3-way match, duplicate invoice, 2/10 early-pay discount, price above PO, 'we changed our bank' fraud, missing delivery, pay on due date, non-vendor invoice, full pay, short pay, overdue reminder, invoice below contract price, cash with no remittance",
      "Guard: approved vendor, bank on file, no duplicates, cash available, over $10,000 needs a person, over $50,000 never (approval can't override it)",
      "Run the agents, +30 days, Reset balances, Approve payment",
      "12 new unit tests",
      "The three agents can run on Coder, each as its own process (agents/zhen/zhen.sh); saves are conflict-safe",
    ],
  },
  {
    version: "0.8.1", date: "2026-12-05",
    title: "Version number, What's new, and Atlas's rules written down",
    summary: "The top bar shows the version and the code it was built from; this page says what each deploy changed.",
    changes: ["Version tag in the top bar, linked here", "Release notes for every deploy so far", "AGENTS.md: Atlas's role, inputs, business logic, output, prompt and limits", "Atlas on Coder now uses the same rules as the in-app Atlas (keep ~$300 per coin, take small profits)", "agents/atlas/atlas.sh: setup / start / stop / status / logs / update for Coder"],
  },
  {
    version: "0.8.0", date: "2026-12-05",
    title: "Atlas runs on Coder; Vercel Workflow takes its trades through the guard",
    summary: "Atlas, our trading agent, now runs in a Coder workspace. You give it a task on the Agent history tab; a Vercel Workflow run waits for Atlas's answer, then the guard decides. Over $1,000 pauses for an approver's Face ID. Atlas holds no broker keys and can't approve.",
    changes: [
      "Atlas on Coder (agents/atlas/atlas.mjs): claims a task, proposes one order with a reason",
      "Agent history tab: Atlas on Coder card with Rebalance ($50), Buy $1,500 (Face ID) and Buy $6,000 (blocked)",
      "Fix: an instant answer from Atlas was lost; each run now starts with its pause already in place",
      "If a run can't be resumed, the proposal goes through the guard directly, so a task never hangs",
      "One fixed broker order id per task and per approval, so a retry can't trade twice",
      "AGENTS.md and agents/README.md explain each agent, what it may and may not do",
    ],
  },
  {
    version: "0.7.0", date: "2026-12-05",
    title: "Big orders wait in a Vercel Workflow run",
    summary: "An order over $1,000 becomes a durable workflow run that pauses until an approver uses Face ID, someone denies it, or 15 minutes pass. Then the run places it through the guard again.",
    changes: ["Approval workflow (pause on a hook)", "GET /api/approvals/:id shows the approval and its run", "Only the Face ID route can mark an approval for execution"],
  },
  {
    version: "0.6.0", date: "2026-12-05",
    title: "QR codes",
    summary: "Open the app on a phone in one scan, and invite approvers with a QR.",
    changes: ["Open on phone in the top bar", "/qr page for the projector, with Download PNG", "QR under each approver invite link"],
  },
  {
    version: "0.5.0", date: "2026-12-05",
    title: "Face ID approvals and Agent history",
    summary: "Orders from $1,000 to $5,000 wait for any 1 of 4 approvers to approve with Face ID; over $5,000 is always blocked. Every Atlas run is logged.",
    changes: ["Approvals tab with invite links (max 4 approvers)", "Agent history tab", "Atlas uses built-in rules (no AI key needed)"],
  },
  {
    version: "0.4.0", date: "2026-12-05",
    title: "Atlas, the trading agent",
    summary: "Atlas proposes one trade at a time through the same guarded path as a person. Desktop two-column layout; installable app.",
    changes: ["Ask Atlas to trade, or every 60 s", "Desktop layout", "App manifest"],
  },
  {
    version: "0.3.0", date: "2026-12-05",
    title: "See what happened to each order",
    summary: "Starting vs current balance, and the order path: request, guard, Alpaca, fill, MongoDB.",
    changes: ["Order path stations", "Order log with steps"],
  },
  {
    version: "0.2.0", date: "2026-12-05",
    title: "Paper trading with a guard",
    summary: "Alpaca paper orders for BTC/USD and ETH/USD, checked by a plain-code guard and logged to MongoDB, behind a trade PIN.",
    changes: ["Guard: allowed coins, size limits, no short selling", "Trade PIN", "Orders logged"],
  },
  {
    version: "0.1.0", date: "2026-12-05",
    title: "Start",
    summary: "Next.js app on Vercel with MongoDB and a health check.",
    changes: ["Scaffold, /api/health, tests"],
  },
];

export const CURRENT = RELEASES[0];
export const COMMIT = process.env.NEXT_PUBLIC_COMMIT || "local";
