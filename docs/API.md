# REST API

Base path `/api/v1`. Everything speaks JSON; every response carries
`X-Content-Type-Options: nosniff` and, unless explicitly cacheable,
`Cache-Control: no-store`.

## Authentication

Public reads need no credential. Everything else takes an API key issued in
`/admin/keys`:

```bash
curl -H "Authorization: Bearer spk_4k7q2m9xab3f_…" https://status.example.com/api/v1/components
```

Sign-in is two steps when the account holds a second factor: `POST
/api/auth/login` returns `{"mfa_required": true, "challenge": "..."}` and **no**
cookie, and `POST /api/auth/mfa/verify` exchanges the challenge plus a TOTP or
recovery code for the session. There is no partially-authenticated state in
between. `POST /api/auth/password` changes the signed-in operator's password and
revokes their other sessions.

The admin console uses a session cookie instead. Cookie-authenticated mutations
additionally require a same-origin request and an `X-CSRF-Token` header; token
callers are exempt, because a browser will not attach an `Authorization` header
on an attacker's behalf.

A malformed or revoked `Authorization` header is a 401, never a silent downgrade
to anonymous. That matters: falling through would let a caller with a revoked key
believe it still had read access.

### Scopes

| Scope | Grants |
| --- | --- |
| `status:read` | The overall indicator |
| `components:read` / `components:write` | Components and their status |
| `incidents:read` / `incidents:write` | Incidents and updates |
| `maintenances:read` / `maintenances:write` | Maintenance windows |
| `subscribers:read` / `subscribers:write` | Subscribers (contact details masked on read) |
| `audit:read` | The audit log |

Anonymous callers implicitly hold the four public read scopes.

### Introspection

```http
GET /api/v1/me
```

Returns the calling credential's own scopes. Use it to discover what you are
allowed to do rather than finding out by attempting it.

```json
{
  "principal": { "type": "api_key", "label": "mcp-readonly" },
  "scopes": ["components:read", "incidents:read", "maintenances:read", "status:read"],
  "page": { "name": "Status", "url": null }
}
```

## Errors

```json
{
  "error": {
    "code": "validation_failed",
    "message": "One or more fields are invalid.",
    "fields": [{ "field": "component_ids", "message": "unknown component cmp_zzz…" }]
  }
}
```

| Code | HTTP | Meaning |
| --- | --- | --- |
| `bad_request` | 400 | Malformed request |
| `unauthorized` | 401 | No credential, or it is invalid/expired/revoked |
| `forbidden` | 403 | Authenticated, but lacking the scope — or a CSRF/origin failure |
| `not_found` | 404 | No such object, or the endpoint is disabled |
| `conflict` | 409 | Illegal state transition |
| `payload_too_large` | 413 | Body over 256 KiB |
| `unsupported_media_type` | 415 | Body was not `application/json` |
| `validation_failed` | 422 | Schema rejection, with per-field detail |
| `rate_limited` | 429 | Over budget; see `Retry-After` |
| `internal_error` | 500 | Unexpected; quote the `reference` when reporting |

Unknown JSON keys are rejected, not ignored.

## Public reads

### `GET /api/v1/summary`

Everything the public page shows, in one request. Cacheable for 15 seconds —
during an outage this is the hottest endpoint in the deployment.

```json
{
  "page": { "id": "page_…", "name": "Status", "headline": "…", "time_zone": "UTC" },
  "status": { "indicator": "major", "description": "Partial System Outage" },
  "components": [
    { "id": "cmp_…", "name": "API", "status": "partial_outage", "group_id": null, "position": 0 }
  ],
  "component_groups": [],
  "incidents": [ /* unresolved, newest first */ ],
  "scheduled_maintenances": [ /* active then upcoming */ ]
}
```

`indicator` is one of `none`, `maintenance`, `minor`, `major`, `critical`. It is
derived from component health *and* open incidents: an incident is often opened
before anyone has decided which component to flip, and the banner must not claim
"All Systems Operational" while an investigation is running.

### `GET /api/v1/status`

The indicator alone, for badges and shell scripts.

### `GET /api/v1/components` · `GET /api/v1/components/{id}`

Component statuses: `operational`, `degraded_performance`, `partial_outage`,
`major_outage`, `under_maintenance`.

### `GET /api/v1/components/{id}/uptime?days=90`

Daily uptime derived from the append-only status-event stream, so a back-dated
correction changes the graph rather than leaving a stale stored percentage.

```json
{
  "component_id": "cmp_…",
  "days": 90,
  "uptime": 0.99981,
  "daily": [
    { "date": "2026-01-01", "uptime": 0.75, "worst_status": "major_outage",
      "down_seconds": 21600, "excluded_seconds": 0 }
  ]
}
```

Weighting: operational and degraded count as up, partial outage as half up,
major outage as down, and maintenance is excluded from both numerator and
denominator. Excluded seconds are reported so the UI can show them honestly
rather than making a day look artificially perfect.

### `GET /api/v1/incidents`

Query: `page`, `per_page` (≤100), `unresolved=true`, `status`.

Hidden incidents are returned only to authenticated callers.

### `GET /api/v1/incidents/unresolved`

What an alerting integration polls.

### `GET /api/v1/incidents/{id}` · `GET /api/v1/incidents/{id}/updates`

`{id}` accepts either the id or the shortlink.

### `GET /api/v1/scheduled-maintenances` · `GET …/{id}`

Same shape as incidents, with `scheduled_for` and `scheduled_until` set.

## Writes

### `POST /api/v1/incidents` — `incidents:write`

```json
{
  "name": "Elevated API error rates",
  "body": "We are investigating elevated error rates on the API.",
  "impact": "major",
  "status": "investigating",
  "component_ids": ["cmp_4k7q2m9xab3f"],
  "component_status": "partial_outage",
  "deliver_notifications": true
}
```

`component_status` is optional; when present the listed components are moved to
it as a side effect. Unknown component ids produce a 422 naming each one, rather
than a generic constraint violation.

### `PATCH /api/v1/incidents/{id}` — `incidents:write`

Doubles as "post an update"; `body` is required, because a status change with no
explanation is the thing subscribers complain about most.

Incidents move forward through `investigating → identified → monitoring →
resolved → postmortem`. Moving backwards returns 409 unless you pass
`"reopen": true`:

```json
{ "error": { "code": "conflict",
  "message": "Moving from \"resolved\" back to \"monitoring\" reopens this incident. Set reopen=true to confirm." } }
```

That guard exists because the API and the MCP server are both driven by
automation: a retried webhook or a confused agent should not silently reopen a
resolved incident and re-notify every subscriber.

Resolving returns the incident's components to operational — but only the ones
this incident touched, and only if no *other* open incident still claims them.
Blindly setting everything green at resolve time is how a status page ends up
lying during overlapping outages.

### `POST /api/v1/incidents/{id}/updates` — `incidents:write`

Post an update without changing the incident's name or impact.

### `DELETE /api/v1/incidents/{id}` — `incidents:write`

Erases published history. Resolving is the normal way to end an incident;
deletion exists for a test post or a wrong page, and is always audited.

### `POST /api/v1/components` · `PATCH` · `DELETE` — `components:write`

A `PATCH` that changes `status` appends to the event stream; one that does not
leaves it alone, so the uptime graph records service health rather than API
traffic.

### `POST /api/v1/scheduled-maintenances` — `maintenances:write`

```json
{
  "name": "Database upgrade",
  "body": "We will upgrade the primary database. Brief write unavailability.",
  "scheduled_for": "2026-02-01T22:00:00Z",
  "scheduled_until": "2026-02-01T23:30:00Z",
  "component_ids": ["cmp_…"]
}
```

Windows move `scheduled → in_progress → verifying → completed`. Setting
`in_progress` flips the listed components to `under_maintenance`; completing
hands them back through the same restore path incidents use. Maximum window
length is 30 days.

## Subscriptions

### `POST /api/v1/subscribers`

Public and tightly rate-limited (5/hour per client).

```json
{ "kind": "email", "email": "you@example.com", "component_ids": [] }
```

Always returns `202 {"status":"pending_confirmation"}` — the same body whether
the address is new, unconfirmed, or already subscribed. The form is not a
membership oracle. Nothing is delivered until the confirmation link is clicked.

```json
{ "kind": "webhook", "endpoint": "https://example.com/hooks/status", "component_ids": [] }
```

Returns `201` with a `signing_secret`, shown once. The endpoint must be https,
on the default port, with no credentials in the URL, and must not resolve to a
private, loopback, link-local or metadata address.

An empty `component_ids` means "all components".

### `GET /api/v1/subscribers/confirm?token=…` · `…/unsubscribe?token=…`

Reached by clicking a link in an email, so both are `GET`. Tokens are single-use
(confirm) and unguessable. Unsubscribing never requires a login: forcing a
recipient to authenticate in order to stop receiving mail is how you get marked
as spam.

### `GET /api/v1/subscribers` — `subscribers:read`

Contact details are masked (`a****@example.com`, `https://hooks.example.com/…`)
even for callers holding the scope. The scope exists so an operator can see they
have 1,200 subscribers and manage them by id — not so an integration can
exfiltrate a mailing list.

### `DELETE /api/v1/subscribers/{id}` — `subscribers:write`

## Operations

### `GET /api/v1/audit` — `audit:read`

Query: `page`, `per_page`, `action`, `outcome`. Includes denied attempts. The
stored IP hash is not serialised.

Every response carries an `integrity` object reporting whether the hash chain
still verifies, so a caller sees a tampered log without having to ask:

```json
{ "integrity": { "verified": true, "entries_checked": 4213 }, "entries": [ … ] }
```

A failure names the first bad row and why — a modified entry, a row removed from
the middle, or entries removed from the end.

### `GET /api/health`

Deliberately terse — `{"status":"ok"}` or a 503. An unauthenticated health
endpoint that reports version numbers or migration state is free reconnaissance.

### `POST /api/v1/jobs/dispatch` · `GET /api/v1/jobs/cron`

Drains the notification queue and prunes expired rate-limit rows. Guarded by
`JOB_TOKEN` (header `X-Job-Token`, or `Authorization: Bearer`) rather than by a
scope: this is infrastructure, and no scope should ever imply "you may drive the
mailer". With `JOB_TOKEN` unset the endpoints return 404 rather than being open.
The `GET` variant exists because Vercel Cron issues a GET.

### `POST /api/v1/keys` · `GET` · `DELETE /api/v1/keys/{id}`

Session-only, `owner`/`admin` only. An API key can never mint another API key.
Requested scopes are clamped to the caller's role. The token is returned once.

## Worked example

```bash
KEY=spk_…
BASE=https://status.example.com

# Open an incident and mark the API degraded.
INCIDENT=$(curl -sS -X POST "$BASE/api/v1/incidents" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"name":"Elevated API error rates",
       "body":"We are investigating elevated error rates.",
       "impact":"major","component_ids":["cmp_4k7q2m9xab3f"],
       "component_status":"partial_outage"}' | jq -r .incident.id)

# Post progress.
curl -sS -X PATCH "$BASE/api/v1/incidents/$INCIDENT" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"status":"identified","body":"A bad deploy. Rolling back."}'

# Close it. Components return to operational automatically.
curl -sS -X PATCH "$BASE/api/v1/incidents/$INCIDENT" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' \
  -d '{"status":"resolved","body":"Rollback complete. Error rates are normal."}'
```
