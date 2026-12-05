# Auto Agents Authority

Agentic Finance Hack (tokens&, New York, 2026-12-05). Next.js app, deployed on Vercel at https://ea-auto-agents.vercel.app.

Paper money only. No real funds, no real broker keys.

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
