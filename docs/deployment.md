# Deployment (Railway)

Railway retired `railway.toml` config-as-code on 2026-12-01; this repo ships **Infrastructure as Code** in `.railway/railway.ts` (Postgres, Redis, `web`, `worker`).

## Steps

1. Push the repository to GitHub and edit `REPO` in `.railway/railway.ts`.
2. Install the Railway CLI, `railway login`, `railway init` (or `railway link`).
3. Set the preserved variables in the Railway dashboard (shared variables or on both services):
   - `AUTH_SECRET` — `openssl rand -base64 48`
   - `CREDENTIAL_ENCRYPTION_KEY` — `openssl rand -base64 32` (**back this up**)
   - `APP_URL` and `WEBHOOK_BASE_URL` — the public URL of the web service, e.g. `https://ominiflow.up.railway.app`
   - Optional: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `AI_DEFAULT_PROVIDER`, `SMTP_URL`, `EMAIL_FROM`
4. `railway config plan` → review → `railway config apply`.
5. Generate a public domain for `web`. The worker needs no public domain.

What happens on deploy:

- **web**: `pnpm install && pnpm build` → pre-deploy `pnpm db:deploy && pnpm db:seed` (migrations + idempotent plans/templates; a failure stops the deploy) → `pnpm start:web`, health check `/api/health` (DB + Redis).
- **worker**: `pnpm install && pnpm db:generate` → `pnpm start:worker`, health check `/health` (DB, Redis, worker state). SIGTERM triggers graceful shutdown; in-flight runs that don't finish are re-delivered and resume from their checkpoint.

## Scaling

- Add worker replicas freely — BullMQ distributes jobs, schedules are deduplicated by scheduler id, and ticks are guarded by Redis locks. Tune `WORKER_CONCURRENCY`.
- Keep `DATABASE_POOL_MAX × (web replicas + worker replicas)` below the Postgres connection limit.
- Redis private networking on Railway is IPv6; the client enables IPv6 automatically for `*.railway.internal`.

## Other hosts

`docker compose up --build` runs Postgres, Redis, web and worker using `docker/web.Dockerfile` and `docker/worker.Dockerfile`.
