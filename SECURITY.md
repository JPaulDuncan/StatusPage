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

**Multi-factor authentication** is TOTP (RFC 6238), implemented against
node:crypto for the same reason the password hasher is: it is the code that
decides whether someone gets in, it is about ninety lines, and every dependency
on the authentication path is a dependency that can be compromised into an
authentication bypass. It is verified against the RFC's own test vectors.

Enrolment is two steps -- generate, then prove a code works -- so a QR code the
phone never saved cannot lock an operator out. Activation issues ten single-use
recovery codes, hashed like passwords, and revokes every other session, because
those were established under weaker authentication. Removing the second factor
requires the current password *and* a current code: an unlocked browser must not
be a route to downgrading an account.

Between the password and the code there is no session at all. The password step
returns an opaque challenge -- a row that expires in five minutes, allows five
attempts, and is destroyed on use -- and only the second step issues a cookie.
There is no partially-authenticated state to steal. Codes are single-use: the
accepted time step is recorded, so a code shoulder-surfed or captured by a
phishing proxy cannot be replayed during the 90 seconds it would otherwise stay
valid.

`REQUIRE_MFA=true` makes it mandatory. An operator who has not enrolled can
then reach the enrolment screen and nothing else -- the API guard refuses every
other request from an unenrolled session -- so turning it on stops people
working until they enrol rather than locking them out.

**Password changes** are available to a signed-in operator who can supply their
current password, and revoke every other session on success. There is still no
email-based reset flow; see the gap list.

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
carries no `unsafe-inline` at all -- not for scripts, and not for styles either.
Every layout rule lives in `globals.css` as a class, so nothing in the
application emits a `style` attribute or an inline `<style>` block; this is
verified in a real browser rather than assumed.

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
| Second-factor verification | 5 / 5 min |
| Failed API-key presentations (per key) | 20 / 5 min |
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

Failed API-key presentations are budgeted per key rather than per client, so an
attacker grinding one key's secret from a botnet does not get a fresh budget
from every address.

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

The connection is then made to the address the guard validated, not to the
hostname. This is what closes the DNS-rebinding window: handing a hostname to an
HTTP client means a second lookup happens between the check and the connection,
and a record the attacker controls can answer "public" the first time and
`169.254.169.254` the second. Delivery therefore uses `node:https` directly with
the validated IP as the connect target, while `servername`, the `Host` header
and `checkServerIdentity` all still carry the registered hostname -- so TLS is
verified against the name, never against the IP.

Deliveries do not follow redirects (a redirect would re-introduce the lookup
this exists to avoid), have an 8-second timeout, and read at most 8 KiB of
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

**Integrity.** The table is append-only at the database level: a trigger rejects
every UPDATE and DELETE. That is not a boundary against a superuser -- they can
disable the trigger -- but it stops every accident and every ordinary account.

On top of that the rows are chained. Each carries an HMAC over its own canonical
contents and the previous row's hash, keyed from `SECRET_KEY`, which lives in
the environment rather than the database. An attacker who reaches Postgres alone
therefore cannot edit a row and recompute the chain to match. Three tampering
modes, and what catches each:

| Tampering | Detected by |
| --- | --- |
| A row modified | its own hash no longer matches its contents |
| A row removed from the middle | the next row's recorded `prev_hash` no longer matches what precedes it |
| Rows removed from the end | the sequence's `last_value` stays ahead of the highest surviving row -- sequences do not roll back |

All three are exercised against a live database in the test suite. The result is
reported on the audit page and in `GET /api/v1/audit`, so an operator sees it
without having to know to ask. This does not prevent tampering; it makes
tampering detectable, which is the most a log stored beside the application can
honestly offer. Shipping rows off-box remains the stronger answer.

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

- **No email-based password reset.** A signed-in operator can change their own
  password, but an operator who has forgotten it needs another owner, or
  database access, to recover. A reset flow is an authentication bypass with a
  stamp of approval on it -- token lifetime, email trust and account enumeration
  all have to be right at once -- so it is not built rather than built badly.
- **MFA enrolment shows a setup key, not a QR code.** Rendering a QR would mean
  either a dependency on the authentication path or a few hundred lines of
  encoder; the `otpauth://` URI and the grouped manual-entry key work with every
  authenticator, with more typing.
- **Recovery codes are the whole account-recovery story.** Run out of them with
  a lost device and another owner has to intervene.
- **Audit integrity is detection, not prevention.** A superuser can disable the
  trigger, and one who also holds `SECRET_KEY` can recompute the chain. Rows are
  not shipped off-box.
- **The sliding window is an approximation.** It weights the previous window
  rather than storing a timestamp per request, so it can be off by a rounding
  error at the boundary. It cannot be off by a burst, which was the point.
- **`frame-ancestors 'none'` blocks embedding the status page.** Many teams want
  a status widget in their own dashboard. Relaxing this for the public routes
  only is a one-line change in `src/lib/security/headers.ts`; it is not done by
  default because clickjacking on the admin console is the worse outcome.
- **No per-tenant isolation.** One deployment hosts one page. Every table carries
  a `page_id`, so multi-tenancy is a routing change rather than a migration, but
  nothing in the current code can address a second page -- which keeps
  tenant-isolation bugs out of scope entirely.
- **The MCP server's own HTTP rate limiter is per-process.** It is designed to
  run as a single instance; replicate it and the limit multiplies. Its upstream
  calls are still limited by the status page itself, which is the limit that
  matters.
- **The `console` email provider logs message bodies**, including recipient
  addresses. It is the default so a fresh deployment cannot email real people by
  accident; do not leave it on in production with real subscribers.
- **Redis is trusted once reachable.** A rate-limit backend that an attacker
  controls can be made to permit everything. Keep it on a private network, give
  it a password, and use `rediss://` across any boundary.

## Closed since the first release

Recorded because the reasoning still applies to anyone evaluating the design:
fixed-window rate limiting (2x boundary burst), `unsafe-inline` in `style-src`,
the DNS-rebinding window between the SSRF check and the connection, the absence
of multi-factor authentication, and an audit log that could be edited by anyone
with database access.

## What is deliberately not built

- **Sessions in a JWT.** Revocation matters more than statelessness here.
- **An ORM.** Hand-written parameterised SQL is auditable in a way a query
  builder's generated output is not, and this schema is small.
- **SMS or email as a second factor.** Both are recoverable by an attacker who
  controls the carrier or the mailbox, and email as a second factor is
  circular when email is also the account identifier.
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
