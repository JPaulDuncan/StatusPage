# StatusPage

A self-hostable status page in the mould of Atlassian Statuspage: a public page
showing component health, incidents and maintenance windows; an admin console
for operators; a REST API; and an MCP server so an agent can read status and, if
you let it, publish incidents.

It runs as a container (Docker, Fly, Cloud Run, ECS) or on Vercel, against any
Postgres.

```
┌────────────────┐         ┌──────────────────────────────┐        ┌────────────┐
│ Public visitor │────────▶│  Next.js app                 │───────▶│ PostgreSQL │
└────────────────┘         │   • public status page       │        └────────────┘
┌────────────────┐         │   • /admin console (session) │
│ Operator       │────────▶│   • /api/v1   (API key)      │
└────────────────┘         └──────────────┬───────────────┘
┌────────────────┐    MCP                 │ REST + scoped API key
│ Agent / LLM    │────────▶┌──────────────┴───────────────┐
└────────────────┘         │  MCP server (separate image) │
                           └──────────────────────────────┘
```

The MCP server holds no database credentials. It is a client of the same public
REST API a third-party integrator would use, so every action it takes is
scope-checked, rate-limited and written to the audit log by the same code that
handles a human operator. That is the central design decision of this project;
[SECURITY.md](SECURITY.md) explains the rest.

## What it does

**Public page** — overall status banner, components grouped and colour-coded,
90-day uptime bars, active incidents with their full update timeline, scheduled
maintenance, paginated incident history, and email/webhook subscriptions.

**Admin console** — sign in (with TOTP two-factor, optionally mandatory), flip
component status, open and update incidents, schedule maintenance, manage
subscribers, issue scoped API keys, read the tamper-evident audit log.

**REST API** — `/api/v1`, documented in [docs/API.md](docs/API.md). Public reads
need no credential; writes need an API key with the right scope.

**MCP server** — six read tools and five write tools, gated by the API key's
scopes and by a read-only switch. See [docs/MCP.md](docs/MCP.md).

## Quick start

### Docker Compose

```bash
cp .env.example .env
# At minimum set SECRET_KEY, JOB_TOKEN, POSTGRES_PASSWORD, MCP_HTTP_TOKEN
# (openssl rand -base64 32 for each) and ADMIN_EMAIL.
docker compose up --build web db scheduler
```

The entrypoint applies migrations and, on an empty database, creates one owner
account. If you left `ADMIN_PASSWORD` blank, the generated password is printed
once in the container log — grab it before you scroll past. Then open
<http://localhost:3000> and sign in at `/admin/login`.

To bring the MCP server up, issue an API key in `/admin/keys`, put it in `.env`
as `STATUSPAGE_API_KEY`, and `docker compose up mcp`.

### Local development

```bash
npm install
createdb statuspage    # or: docker run -p 5432:5432 -e POSTGRES_PASSWORD=... postgres:16
# Redis is optional locally; the limiter defaults to the database backend.
cp .env.example apps/web/.env.local     # set DATABASE_URL
npm run migrate
npm run seed           # owner account + four starter components
npm run dev
```

`npm run seed` prints a generated owner password unless you set
`ADMIN_PASSWORD`. In development a well-known `SECRET_KEY` is used if you have
not set one, and the app says so loudly on every boot.

### Vercel

Import the repo and set **Root Directory** to `apps/web` -- this is an npm
workspace, and that one setting is what makes the build resolve. Leave Build
Command, Output Directory and Install Command on their defaults, then set the
environment variables from `.env.example`. Details, and why `vercel.json`
deliberately contains no paths, in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Screen mocks

Static previews, openable straight from a browser -- no server, no database.

| Directory | What it is |
| --- | --- |
| [`mocks/`](mocks/) | **As built.** Every screen, linking the application's real `globals.css` so it cannot drift from the product. |
| [`mocks-console/`](mocks-console/) | **A direction: dense.** The status page as an operations instrument -- latency traces, blast radius, keyboard navigation, dark-first. For the on-call engineer. |
| [`mocks-calm/`](mocks-calm/) | **A direction: quiet.** The status page as reassurance -- one enormous plain-English sentence, then what it means for you specifically. For the worried customer. |

The two alternatives are the same product told to two different readers, which
is the real tension in a status page: the person deciding whether to page
someone and the person deciding whether to keep working need almost opposite
things. Each directory has a README arguing its case, including what got cut and
why. Uptime figures in all three are computed with the product's own weighting,
so no mock can quietly show a number the app would not.

## Layout

```
apps/web/                    Next.js app: public page, admin console, REST API
  src/db/                    migrations (plain SQL) + migration runner
  src/lib/auth/              passwords, sessions, API keys, scopes
  src/lib/security/          CSP, CSRF, rate limits, SSRF guard, redaction
  src/lib/domain/            status rollup, uptime, incident lifecycle
  src/lib/repo/              parameterised SQL, one module per resource
  src/lib/services/          write logic shared by every entry point
apps/mcp/                    MCP server (stdio + streamable HTTP)
docs/                        API, MCP, deployment, threat model
```

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server on :3000 |
| `npm run build` | Build both workspaces |
| `npm run migrate` | Apply pending SQL migrations |
| `npm run seed` | Create the owner account and starter components |
| `npm test` | Unit tests (domain logic and security primitives) |
| `npm run typecheck` | TypeScript, strict, both workspaces |
| `npm run mcp` | Run the MCP server |

## Security

Read [SECURITY.md](SECURITY.md) before exposing this to the internet. It covers
what is defended, how, and — in its last section — what is deliberately *not*
defended yet.

## License

MIT.
