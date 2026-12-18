# Payment Tracker

Simple Node.js app to track payments received, pending payments (with status), and a small income dashboard.
Stack: Express + Prisma + Postgres, plain HTML/JS frontend. Amounts are in ₹.

## Deploy on Vercel

1. Push this folder to a GitHub repo and import it in Vercel.
2. In the Vercel project: **Storage → Create → Neon (Postgres)** and connect it to the project.
   This adds a `DATABASE_URL` env var automatically.
3. Deploy. The `vercel-build` script runs `prisma generate && prisma db push`, so the tables are created on the first deploy.

## Run locally

```bash
npm install
# put a Postgres connection string in .env (a free Neon database works fine):
# DATABASE_URL="postgresql://user:pass@host/db?sslmode=require"
npm run db:push     # creates the tables
npm run dev         # http://localhost:3000
```

## Notes

- Statuses for pending entries: Pending, Partial, Paid, Cancelled. "Open" = Pending + Partial.
- Dashboard cards "Pending to receive" and "Overdue" always show current open entries; the date range only affects income.
- Financial year preset is April to March.
- **There is no login.** Anyone with your Vercel URL can see and edit the data. Before sharing the link, turn on
  Vercel's Deployment Protection (Project → Settings → Deployment Protection), or ask me to add a simple password.
