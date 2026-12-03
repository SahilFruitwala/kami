# Host on Vercel, for its free tier and zero-setup deploys

KAMI is a personal app with light, bursty traffic. Hosting should cost nothing while usage is small, and shipping a change should be a `git push`, not a server to keep patched. Vercel's Hobby plan gives both: free serverless functions and static hosting, deploys from git, and a preview deployment for every branch.

## Decision

- Build with Nitro's `vercel` preset (`vite.config.ts`). Static assets go to Vercel's CDN; pages and `/api/*` run as one serverless function.
- Static security headers live in `vercel.json`; the page CSP is set per response in `src/start.ts`.
- Work that outlives a response uses `waitUntil` from `@vercel/functions` (`src/server/background.ts`). Narration and research stay inside the Hobby function budget (300 s) by handing off to a fresh invocation (ADR 0001).
- The Postgres pool is attached with `attachDatabasePool` so idle connections close before an instance is suspended (`src/lib/db.server.ts`).
- Data and services stay off Vercel and portable: Postgres on Neon, files on R2, auth on Clerk, cache on Upstash.

## Considered Options

- **Always-on Node server** (Fly.io, Railway, Render, a VPS with the existing Docker setup). No cold starts and plain background tasks with no time limit, but it costs money from day one or sleeps on free tiers, and needs more setup per deploy.
- **Cloudflare Workers / Pages.** Generous free tier and R2 is already in use, but `pg`, `undici`, `linkedom` and the DNS-pinned safe fetch don't run on the Workers runtime without rework.
- **Netlify.** Similar model and free tier; no reason to prefer it over Vercel's first-class `waitUntil`/`getDeadline` support in Nitro.

## Consequences

- Long jobs must fit the function time limit or chain themselves (ADR 0001); a real job queue would be the next step if that grows painful.
- The first request after an idle period pays a cold start, so keep the server bundle lean.
- Serverless instances each open their own database connections: the pool is capped (`DATABASE_POOL_MAX`, default 5) and idles out quickly.
- Moving hosts means changing the Nitro preset, porting the `vercel.json` headers, and replacing `waitUntil`/`getDeadline` and the `VERCEL_URL` hand-off with the new host's equivalents. Nothing in the data layer is tied to Vercel.
