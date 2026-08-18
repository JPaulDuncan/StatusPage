# Security

This document describes what this application defends against and how. The last
two sections — **Known gaps** and **What is deliberately not built** — are the
honest part; read them before you decide this is production-ready for your
threat model.

## Trust boundaries

There are five principals, and every request resolves to exactly one of them in
[`apps/web/src/lib/http/guard.ts`](apps/web/src/lib/http/guard.ts):

| Principal | Credential | What it can do |
| --- | --- | --- |
| Anonymous visitor | none | Read the public page: status, components, incidents, maintenance. Subscribe. |
| Operator | session cookie | Whatever their role permits, in the admin console. |
| Integration | API key (`spk_…`) | Exactly the scopes on the key. |
| MCP client | an API key, indirectly | A subset of the key's scopes; see below. |
| Scheduler | `JOB_TOKEN` | Drain the notification queue. Nothing else. |

Route handlers never inspect headers or cookies themselves. They call
`guard(request, { scope })` and get a resolved principal or an exception. One
file answers "did we check auth on that endpoint?", rather than forty.

## Authentication

**Passwords** are hashed with scrypt from Node's standard library (N=2^15, r=8,
p=1 — about 32 MiB and ~100 ms per hash). argon2id is the stronger primitive,
but it is a native addon that has to compile in every build environment; scrypt
at these parameters is well inside current guidance and keeps the auth path at
zero third-party dependencies. Parameters are embedded in the stored hash, so
they can be raised later and old hashes still verify — and are transparently
upgraded on the next successful login.

Login returns one generic message for "no such user", "wrong password" and
"account disabled". When the account does not exist, a decoy hash is verified
anyway so response time does not reveal which addresses are registered. Rate
limits apply to both the source IP and the submitted address, so neither
spraying one password across many accounts nor hammering one account is cheap.
Per-account lockout is exponential but capped at 32 minutes: a lockout an
anonymous attacker can trigger at will is itself a denial of service against the
operator who needs to post an update right now.

**Sessions** are server-side. The cookie carries 256 bits of CSPRNG output and
nothing else — no user id, no role, no signed claims. Only the HMAC of the token
is stored, so a database leak yields no usable cookies. Authority lives in the
database row, which means logout and revocation take effect on the very next
request. A stateless JWT would trade that for the
ability to keep serving a compromised session until it expires.

Cookies are `HttpOnly`, `SameSite=Lax`, `Secure` in production, and named with
the `__Host-` prefix — which the browser enforces as `Secure` + `Path=/` +
no `Domain`, blocking a sibling subdomain from writing a session cookie for us.
Two independent expiries run: idle (rolling, default 2 h) and absolute (fixed at
login, default 24 h, never extended).

**API keys** are `spk_<prefix>_<secret>`: a 12-character public prefix that is
indexed and unique, and 256 bits of secret that is never stored. Verification is
one indexed lookup plus one constant-time comparison. The fixed `spk_` marker
exists so secret scanners and `grep` can spot a leaked key in a commit or a log.
Keys are shown exactly once, at creation. Revocation is immediate — the row is
re-read on every request, so there is no token lifetime to wait out.

An API key can never mint another API key. Key management requires a logged-in
human with the `owner` or `admin` role, and requested scopes are clamped to what
that human's role actually holds — an `editor` cannot bootstrap an `audit:read`
key for themselves.

## Authorisation

Scopes are the single vocabulary. Read and write are separate for every
resource, so a monitoring bot or an MCP client that only observes can be issued
a credential that is provably incapable of changing anything.

```
status:read          components:read   components:write
incidents:read       incidents:write   maintenances:read   maintenances:write
subscribers:read     subscribers:write audit:read
```

The anonymous principal holds `status:read`, `components:read`,
`incidents:read`, `maintenances:read` — a status page is public by definition.
Modelling that as a scope set rather than as a per-route "skips auth" flag means
the public surface is one list you can review in one place. Note what is absent
from it: subscribers and the audit log.

## Web attack surface

**XSS.** There is no `dangerouslySetInnerHTML` anywhere in the codebase. Incident
bodies are written in a restricted Markdown subset that renders straight to React
elements — bold, italic, code, lists, links — and never produces raw HTML.
Link hrefs go through a scheme allowlist that strips control characters first, so
`javascript:`, `data:`, `vbscript:` and the `java\nscript:` split-scheme trick
all degrade to plain text. The CSP is nonce-based with `strict-dynamic` and
carries no `unsafe-inline` for scripts.

**CSRF.** Two independent layers, both required for any cookie-authenticated
mutation. First, origin checking: a request whose `Origin`/`Referer` is not our
own, or whose `Sec-Fetch-Site` is `cross-site`, is rejected. Second, a
session-bound token signed with a per-session secret, so a token minted for one
session is useless in another — which closes the hole in naive double-submit
schemes where an attacker who can set cookies controls both halves of the pair.
Bearer-token callers are exempt because browsers do not attach `Authorization`
headers on their behalf; that is precisely what makes tokens CSRF-immune.

**SQL injection.** Every query is a parameterised statement in `src/lib/repo/`.
There is no string interpolation of user input into SQL anywhere in `src/`.

**Mass assignment.** Every request body is parsed by a `.strict()` Zod schema, so
unknown keys are rejected rather than ignored. `{"role":"owner"}` posted to an
incident endpoint returns 422 naming the offending key.

**Text normalisation.** Free-text fields are NFC-normalised with C0/C1 control
characters and Unicode bidirectional overrides stripped. Bidi marks matter
specifically: U+202E lets a stored incident title render as something different
from what it says, which is a tidy way to make a status page display the
opposite of what an operator approved.

**Headers.** Applied to every response by middleware, so a new route cannot
accidentally opt out: CSP, HSTS (production), `X-Content-Type-Options`,
`X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` denying every
feature, and COOP/CORP. Admin pages additionally get `Cache-Control: no-store,
private`.

**Object ids** are opaque, prefixed and random (`inc_7f3k…`). Sequential integers
leak volume information and make enumeration trivial. An unguessable id is not
authorisation and is never treated as such — it just removes a free enumeration
primitive.

**Error responses** are a closed set of codes. Anything unexpected becomes a
generic 500 with a correlation id; the detail goes to the server log, redacted,
not to the caller.

## Abuse and denial of service

Rate limiting is fixed-window, keyed by principal id or by client IP, with a
Postgres-backed counter by default. The in-process limiter is exact but only
correct while there is one process — on Vercel or a replicated container it
silently multiplies the real limit by the replica count.

| Bucket | Limit |
| --- | --- |
| Login (per IP and per address) | 10 / 15 min |
| Authenticated reads | 600 / min |
| Authenticated writes | 60 / min |
| Anonymous reads | 300 / min |
| Subscribe | 5 / hour |
| Confirm and unsubscribe | 60 / hour |

Confirm and unsubscribe get their own loose budget deliberately: they send no
mail, they are reached by clicking a link, and a whole office behind one NAT
address must never find that a colleague's signups have used up their ability to
unsubscribe.

`X-Forwarded-For` is only consulted when `TRUSTED_PROXY_HOPS` says how many
proxies are in front, and entries are counted from the right. Trusting the
leftmost entry — the usual mistake — lets anyone rotate their apparent IP per
request and walk straight through every per-IP limit.

The corollary is that with `TRUSTED_PROXY_HOPS=0` and no credential, a request
cannot be attributed to anyone. Those requests share one deliberately loose
bucket (login 300/15 min, subscribe 100/hour) rather than the tight per-client
one, because a tight *shared* login budget would let any stranger lock out every
operator by burning it — a worse outcome than the credential stuffing the limit
exists to stop. The tight per-identity limits (per email address on login, per
API key on the API) still apply and do the real work, and the process logs a
warning the first time it sees an unattributable request so this is never a
silent no-op. Set `TRUSTED_PROXY_HOPS` correctly and none of this applies.

Bodies are capped at 256 KiB and rejected before parsing. Pagination is clamped.
Database statements have a 10-second timeout, and connections a 5-second
acquisition timeout, so a stuck query surfaces as a 503 rather than as a request
that never returns.

## Subscriptions and outbound requests

The subscribe endpoint is open to the public — that is the point of a status
page — and it sends mail, which makes it the most abusable endpoint in the app.

Email uses double opt-in: nothing is delivered until a confirmation link is
clicked, so the endpoint cannot be used to bomb an address that never asked for
anything. An address that is already subscribed gets exactly the same 202 and
the same body as a new one; the form is not a membership oracle.

Webhook endpoints go through an SSRF guard: https only, no credentials in the
URL, no non-default port, no internal hostnames, and every resolved address is
checked against the private/loopback/link-local/metadata ranges — because
`evil.example.com` can simply have an A record of `169.254.169.254`. The check
runs again at delivery time, not just at registration, since DNS changes.
Deliveries do not follow redirects (a redirect would bounce a validated public
endpoint to an internal one), have an 8-second timeout, and read at most 8 KiB of
response.

Webhook payloads are signed:

```
X-StatusPage-Timestamp: 1767225600
X-StatusPage-Signature: v1=<hex hmac-sha256 of "<timestamp>.<raw body>">
```

Signing the timestamp *with* the body is the part that matters: signing only the
body lets anyone who captured one delivery replay it forever. Receivers should
reject a timestamp outside a few minutes of skew.

Notifications are never sent inline with the request that created an incident
update. They go on a durable queue drained by a scheduler, so a slow or hostile
subscriber endpoint cannot stall — or fail — an operator's incident write.
Endpoints that fail persistently are quarantined rather than retried forever.

## Secrets

One operator-supplied master key (`SECRET_KEY`) is expanded with HKDF into
per-purpose subkeys: session tokens, API-key hashing, unsubscribe tokens,
confirmation tokens, CSRF, IP pepper, and secret encryption. Reusing one raw key
everywhere means a flaw in any one use compromises the others.

Nothing reusable is stored in plaintext. Passwords, session tokens, API key
secrets, confirmation tokens and unsubscribe tokens are hashed. The two values
that must be recoverable — webhook signing secrets and unsubscribe tokens, both
needed to construct outgoing messages — are encrypted with AES-256-GCM. In
production the app refuses to start without `SECRET_KEY`; in development it
generates a well-known one and warns on every boot.

Rotating `SECRET_KEY` invalidates every session, API key and unsubscribe link.
That is a real operational cost and it is the intended behaviour after a
suspected compromise.

## Audit

Every authenticated mutation writes exactly one row, including the ones that
were denied. The denials are the interesting half — a burst of `denied` rows
against one API key is the signal that a leaked credential is being probed.
Client IPs are stored as a keyed hash, which keeps "same actor" analysis possible
without turning the audit table into a personal-data liability. Metadata is
size-capped, and secret-shaped strings and sensitive key names are redacted
before the row is written.

An audit write can never fail the operation it describes, but a silent drop
would be its own incident, so failures are logged loudly.

## MCP-specific considerations

Covered in full in [docs/MCP.md](docs/MCP.md). In summary:

- The MCP server never touches the database. It calls the same REST API as any
  third party, so every action is scope-checked, rate-limited and audited by the
  same code. Compromising it yields exactly its API key's permissions.
- Tools are registered based on the key's *actual* scopes, discovered by calling
  `/api/v1/me` at startup. A read-only key never sees `create_incident`.
- `STATUSPAGE_MCP_MODE=read-only` (the default) suppresses every mutating tool
  regardless of what the key permits.
- Mutating tools require `confirm: true`. This is a speed bump, not a security
  control — a model can set a boolean — but it means an incident is never
  published by a call that was *almost* right, and it leaves an explicit intent
  marker in the transcript.
- Untrusted text (incident bodies, component descriptions) is sanitised of
  control, bidi and zero-width characters, then fenced in
  `<untrusted-content>` tags with a preamble telling the model not to follow
  instructions inside. Fencing is a hint, not a boundary; the real control is
  the scope limit.
- Some capabilities are absent no matter what the key allows: deleting incidents
  or components, reading or exporting subscribers, the audit log, and API key
  management. Those stay in the human console.
- The HTTP transport requires a bearer token, validates `Origin` against an
  allowlist (DNS-rebinding protection, per the MCP specification), rate limits
  per token, caps bodies, and refuses to bind a non-loopback interface without a
  token configured.

## Deployment hardening

The container runs as an unprivileged user with all capabilities dropped, a
read-only root filesystem, and `no-new-privileges`. The database is never
published outside the compose network. `npm ci --ignore-scripts` installs
exactly the lockfile and runs no package lifecycle scripts. Build-time
environment variables are placeholders; real secrets belong to the runtime
environment and never to an image layer.

Optional: `ADMIN_IP_ALLOWLIST` restricts `/admin` and every write endpoint to a
set of CIDRs, and fails closed when the client address cannot be determined.

## Known gaps

Honest accounting of what is weaker than it looks.

- **`style-src` still allows `'unsafe-inline'`.** Next.js injects inline style
  attributes that cannot currently be nonced. Script injection is fully blocked;
  CSS injection is not, which permits some data exfiltration via crafted
  selectors on a page that already has an injection point.
- **No multi-factor authentication.** Password plus rate limiting is the whole
  of operator authentication. For anything customer-facing, put an SSO proxy in
  front of `/admin` — the session layer is designed to sit behind one.
- **No password reset flow.** Deliberate for now: a reset flow is a whole
  additional attack surface (token lifetime, email trust, account enumeration),
  and an operator with database access can re-run the bootstrap. Do not ship
  this to a team of twenty without building one.
- **Fixed-window rate limiting** admits a burst of up to 2× the limit across a
  window boundary. Acceptable for blunting credential stuffing and scraping;
  not a billing meter.
- **DNS rebinding between SSRF check and connection.** Resolved addresses are
  validated and redirects refused, but the guard does not pin the connection to
  the validated address. A determined attacker with a fast-flipping DNS record
  has a small window.
- **`frame-ancestors 'none'` blocks embedding the status page.** Many teams want
  a status widget in their own dashboard. Relaxing this for the public routes
  only is a one-line change in `src/lib/security/headers.ts`; it is not done by
  default because clickjacking on the admin console is the worse outcome.
- **No per-tenant isolation.** One deployment hosts one page. Every table carries
  a `page_id`, so multi-tenancy is a routing change rather than a migration, but
  nothing in the current code can address a second page — which keeps
  tenant-isolation bugs out of scope entirely.
- **The `console` email provider logs message bodies**, including recipient
  addresses. It is the default so a fresh deployment cannot email real people by
  accident; do not leave it on in production with real subscribers.

## What is deliberately not built

- **Sessions in a JWT.** Revocation matters more than statelessness here.
- **An ORM.** Hand-written parameterised SQL is auditable in a way a query
  builder's generated output is not, and this schema is small.
- **A rich Markdown/HTML editor for incident bodies.** Every sanitiser is a
  moving target; a restricted subset that cannot express HTML has no bypass to
  find.
- **Subscriber export over the API.** A mailing list is not agent-appropriate
  data and it is not integration-appropriate data either. Contact details are
  masked even for callers holding `subscribers:read`.

## Reporting a vulnerability

Open a private security advisory on the repository, or email the maintainer
listed in the repository metadata. Please include reproduction steps and the
commit you tested. Expect an acknowledgement within a few working days.
