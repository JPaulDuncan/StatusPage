# Deployment

Two supported shapes: a container (anywhere that runs one) and Vercel. They
differ in exactly one thing — what drives the notification queue — and both use
the same HTTP endpoint for it, so there is one code path to reason about.

## Prerequisites

- PostgreSQL 14 or newer.
- A `SECRET_KEY`: `openssl rand -base64 32`. Every other key is derived from it.
- A `JOB_TOKEN`: `openssl rand -base64 32`. Without it, notification delivery
  never runs (the endpoint returns 404 rather than being open).
- Your public origin as `APP_URL`, exactly as users reach it. It is used for
  links, cookie flags and the same-origin check, so a wrong value breaks sign-in
  in ways that look mysterious.

## Docker Compose

```bash
cp .env.example .env
$EDITOR .env          # SECRET_KEY, JOB_TOKEN, POSTGRES_PASSWORD, ADMIN_EMAIL
docker compose up --build web db scheduler
```

Five services:

- **db** — Postgres, never published outside the compose network.
- **redis** — rate-limit counters, never published either. No persistence is
  configured: losing these on restart costs one window of leniency, not data.
  It still needs `REDIS_PASSWORD` — an unauthenticated Redis reachable on a
  shared network is a shell.
- **web** — the application. Read-only root filesystem, all capabilities
  dropped, `no-new-privileges`, unprivileged user, health-checked.
- **scheduler** — a loop that POSTs to `/api/v1/jobs/dispatch` every 30 seconds.
- **mcp** — the MCP server, bound to loopback. Needs `STATUSPAGE_API_KEY`, so
  bring it up after you have issued a key.

The entrypoint applies migrations before the web process starts. Migrations take
a Postgres advisory lock, so several replicas starting at once is safe: one
applies, the others wait and find nothing to do. Set `RUN_MIGRATIONS=off` when a
separate job owns schema changes.

On an empty database with `ADMIN_EMAIL` set, one owner account is created. Leave
`ADMIN_PASSWORD` blank and a random password is generated and printed once in
the container log — capture it before it scrolls away. There is no fixed default
password, ever.

## Any other container platform

The image is a standard Next.js standalone build listening on `$PORT`
(default 3000).

```bash
docker build -t statuspage:latest .
docker run --rm -p 3000:3000 \
  -e DATABASE_URL=postgres://… \
  -e APP_URL=https://status.example.com \
  -e SECRET_KEY=… -e JOB_TOKEN=… \
  -e TRUSTED_PROXY_HOPS=1 \
  statuspage:latest
```

Set `TRUSTED_PROXY_HOPS` to the number of proxies actually in front of the
container. Getting this wrong is the most common way to break rate limiting:
too low and every client looks like your load balancer; too high and a client
can forge its own address through `X-Forwarded-For` and walk past every per-IP
limit. If nothing fronts the container, use `0`.

Point a scheduler at `POST /api/v1/jobs/dispatch` with header
`X-Job-Token: $JOB_TOKEN` every 30–60 seconds. Kubernetes CronJob, systemd
timer, Cloud Scheduler — anything that can make an authenticated HTTP request.

Health check: `GET /api/health`, which returns 200 or 503 and nothing else
useful to a stranger.

## Vercel

This is an npm workspace, so the one setting that matters is **Root Directory**.

1. Import the repository.
2. In **Settings → General**, set **Root Directory** to `apps/web`.
   Leave "Include source files outside of the Root Directory" enabled -- the
   workspace's `package.json` and lockfile live at the repository root and the
   install step needs them.
3. Leave Build Command, Output Directory and Install Command on their defaults.
   Vercel detects Next.js, installs from the workspace root, runs `next build`
   inside `apps/web`, and finds `.next` there.
4. Set the environment variables from `.env.example`. Use a pooled connection
   string (Neon, Supabase pooler, PgBouncer) -- serverless functions open
   connections per instance and will exhaust a direct-connection limit.
5. Set `DATABASE_SSL=require`, or `no-verify` if your provider still ships a
   self-signed certificate.
6. Set `CRON_SECRET` to the same value as `JOB_TOKEN`. Vercel Cron sends it as
   `Authorization: Bearer …`, which is what `GET /api/v1/jobs/cron` checks.
7. Run migrations once against the production database:
   `DATABASE_URL=… npm run migrate`.

### Why `vercel.json` carries no paths

Relative paths in `vercel.json` resolve against the **Root Directory**, not the
repository root. So with Root Directory set to `apps/web`, an
`outputDirectory` of `apps/web/.next` is looked for at
`apps/web/apps/web/.next` and the deploy fails with:

```
Error: The Next.js output directory "apps/web/.next" was not found at
"/vercel/path0/apps/web/apps/web/.next".
```

An `installCommand` of `npm ci` fails the same way, one step later: run inside
`apps/web` there is no lockfile to install from.

Rather than write paths that are correct for exactly one value of a dashboard
setting, `vercel.json` sets no paths at all and lets Vercel's own detection
place them. What it does carry -- `crons` and `headers` -- is expressed in URL
routes, which are independent of where the project root sits.

### Vercel-specific notes

- **Cron granularity.** Hobby projects get daily cron only, which is what the
  committed `30 9 * * *` schedule reflects. Notification delivery then drains
  once a day: an incident update will not reach subscribers until the next run.
  For anything real, use a Pro plan with a minute-level schedule, or point an
  external scheduler at `POST /api/v1/jobs/dispatch` instead.
- **`RATE_LIMIT_BACKEND` must not be `memory`.** The in-process limiter is
  per-instance, and Vercel runs many isolated instances, so a memory limiter
  silently multiplies every limit by the instance count. Use `database`, or
  `redis` with a managed Redis.

## Rate-limit backend

`RATE_LIMIT_BACKEND` picks where counters live. All three options run the same
sliding-window algorithm, so this is a choice about cost and sharing rather than
about strictness.

- `redis` — atomic (the whole decision is one Lua script), shared across
  replicas, cheapest per check. Needs `REDIS_URL`. Use `rediss://` across any
  network boundary; Redis authenticates with a password sent in the clear.
- `database` — shared across replicas with no extra infrastructure. One
  transaction per check. The default, and fine up to a busy status page.
- `memory` — single process only. Correct on a laptop, silently wrong the
  moment you scale to two containers.

If Redis is configured but unreachable, the limiter degrades to `database` and
logs it (once a minute, not once a request). Limiting keeps working; it just
costs more.

## Multi-factor authentication

Operators enrol from **Security** in the console. Enrolment is two steps —
generate, then prove a code — so a QR that never saved cannot lock anyone out.
Ten single-use recovery codes are shown once at activation.

Set `REQUIRE_MFA=true` to make it mandatory. This is safe to turn on with
accounts already in place: an operator without a second factor can still sign in
and reach the enrolment screen, and nothing else, until they enrol. Set
`MFA_ISSUER` to whatever should appear beside the account in an authenticator.

There is no email-based password reset. If an operator loses both their password
and their recovery codes, another owner resets the account, or you re-run the
bootstrap against the database.

## Behind a reverse proxy

Terminate TLS at the proxy and forward to the container. The application sets
HSTS itself in production; do not also set it at the proxy with a shorter
max-age, or the shorter one wins on some paths.

```nginx
location / {
    proxy_pass http://statuspage:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

With this one hop, set `TRUSTED_PROXY_HOPS=1`.

If you want the admin console reachable only from your network, set
`ADMIN_IP_ALLOWLIST` to a comma-separated list of CIDRs. It gates `/admin` and
every write endpoint, and fails closed when the client address cannot be
determined — which means it also requires `TRUSTED_PROXY_HOPS` to be right.

## Email

The default provider is `console`: messages are written to the process log
instead of being sent. That is deliberate, so a fresh deployment cannot email
real people while someone is still testing. It also means subscriber addresses
appear in your logs — switch away from it before you have real subscribers.

For real delivery, set `EMAIL_PROVIDER=http` with `EMAIL_API_URL` and
`EMAIL_API_KEY` pointing at any provider with a Resend-shaped JSON API
(`{from, to, subject, text}`).

## Backups and recovery

Everything lives in Postgres. Back it up as you back up any other database.

`SECRET_KEY` is not in the database and is not recoverable from it. Store it
wherever you store your other secrets. If you lose it, sessions, API keys,
unsubscribe links and encrypted webhook secrets all become unusable — the data
survives, the credentials do not.

Rotating `SECRET_KEY` has the same effect, which is exactly what you want after
a suspected compromise: change it, and every issued credential dies at once.

## Upgrading

```bash
git pull
docker compose build
docker compose up -d
```

Migrations run automatically on start, forward-only. There are no
down-migrations: rolling a schema backwards in production is a restore, not a
script. Take a backup before upgrading across a release that adds a migration.

## Operational checklist

- [ ] `SECRET_KEY` set, stored in a secret manager, not in the image
- [ ] `APP_URL` matches the public origin exactly, including scheme
- [ ] `TRUSTED_PROXY_HOPS` matches the real topology
- [ ] `RATE_LIMIT_BACKEND` is `redis` or `database` if more than one instance runs
- [ ] `REDIS_URL` uses `rediss://` if Redis is not on a private network
- [ ] `REQUIRE_MFA=true`, or every operator has enrolled anyway
- [ ] Audit chain reports verified on `/admin/audit`
- [ ] `JOB_TOKEN` set and a scheduler actually calling the endpoint
- [ ] Owner password rotated away from the generated one
- [ ] API keys have expiries and the narrowest scopes that work
- [ ] `EMAIL_PROVIDER` switched off `console` before real subscribers exist
- [ ] Database backups running and restore tested
- [ ] `GET /api/health` monitored from outside the deployment

That last one deserves its own sentence: monitor the status page from somewhere
that is not the infrastructure the status page describes. A status page that
goes down with the platform it reports on has failed at its only job.
