"""Generate static mockups of every StatusPage screen.

They link the application's real globals.css rather than carrying a copy, so a
change to the product's styling shows up in the mocks instead of leaving them
quietly out of date.
"""
import html
import os
import random

OUT = os.path.dirname(os.path.abspath(__file__))
os.makedirs(OUT, exist_ok=True)

PAGES = [
    ("mock-1.html",  "Public",   "Status page - all operational"),
    ("mock-2.html",  "Public",   "Status page - active incident"),
    ("mock-3.html",  "Public",   "Status page - maintenance in progress"),
    ("mock-4.html",  "Public",   "Incident detail"),
    ("mock-5.html",  "Public",   "Incident history"),
    ("mock-6.html",  "Public",   "Subscribe"),
    ("mock-7.html",  "Public",   "Subscription confirmed"),
    ("mock-8.html",  "Admin",    "Sign in"),
    ("mock-9.html",  "Admin",    "Dashboard"),
    ("mock-10.html", "Admin",    "Components"),
    ("mock-11.html", "Admin",    "Open a new incident"),
    ("mock-12.html", "Admin",    "Incident - post an update"),
    ("mock-13.html", "Admin",    "API keys"),
    ("mock-14.html", "Admin",    "Subscribers"),
    ("mock-15.html", "Admin",    "Audit log"),
    ("mock-16.html", "Admin",    "Security - two-factor and password"),
    ("mock-17.html", "Public",   "Sign in - second factor"),
]
INDEX = {name: i for i, (name, _, _) in enumerate(PAGES)}


# Uptime weighting, copied from lib/domain/uptime.ts so the mocked percentages
# are the ones the real page would compute rather than numbers typed by hand.
# Note the consequence, which is deliberate in the product: a degraded day still
# scores 100%, because slow is not down.
UP_WEIGHT = {
    "operational": 1.0,
    "degraded_performance": 1.0,
    "partial_outage": 0.5,
    "major_outage": 0.0,
    "under_maintenance": None,  # excluded from both numerator and denominator
}


def uptime(seed, outages=()):
    """90 daily bars plus the percentage they imply.

    `outages` is a list of (days_ago, status, hours); everything else is a fully
    operational day, with a little incidental degradation so the strips do not
    look machine-perfect.
    """
    rng = random.Random(seed)
    days = [("operational", 24.0)] * 90
    for days_ago, status, hours in outages:
        days[89 - days_ago] = (status, float(hours))
    for i, (status, _) in enumerate(days):
        if status == "operational" and rng.random() < 0.02:
            days[i] = ("degraded_performance", round(rng.uniform(1.0, 5.0), 1))

    counted = 0.0
    weighted = 0.0
    spans = []
    for i, (status, hours) in enumerate(days):
        weight = UP_WEIGHT[status]
        if weight is None:
            excluded = hours
            counted += 24.0 - excluded
            weighted += 24.0 - excluded
        else:
            counted += 24.0
            weighted += (24.0 - hours) + hours * weight
        day_pct = "100%" if status == "operational" else f"{((24.0 - hours) + hours * (weight or 0)) / 24 * 100:.2f}%"
        ago = 89 - i
        when = "today" if ago == 0 else f"{ago} days ago"
        spans.append(f'<span data-status="{status}" title="{when}: {day_pct}"></span>')

    pct = f"{weighted / counted * 100:.2f}%" if counted else "no data"
    return (
        '<div class="uptime">'
        f'<div class="uptime-bars">{"".join(spans)}</div>'
        '<div class="uptime-legend"><span>90 days ago</span>'
        f'<span>{pct} uptime</span><span>Today</span></div>'
        "</div>"
    )


STATUS_LABEL = {
    "operational": "Operational",
    "degraded_performance": "Degraded Performance",
    "partial_outage": "Partial Outage",
    "major_outage": "Major Outage",
    "under_maintenance": "Under Maintenance",
}


def component(name, desc, status, seed, outages=()):
    return (
        '<div><div class="component"><div>'
        f'<div class="name">{html.escape(name)}</div>'
        f'<div class="description">{html.escape(desc)}</div></div>'
        f'<span class="status-pill" data-status="{status}">{STATUS_LABEL[status]}</span>'
        "</div>" + uptime(seed, outages) + "</div>"
    )


def group(title):
    return f'<div class="component-group-title">{html.escape(title)}</div>'


def shell(filename, body, wide=False):
    idx = INDEX[filename]
    _, section, title = PAGES[idx]
    prev_link = f'<a href="{PAGES[idx - 1][0]}">&larr; prev</a>' if idx > 0 else '<span class="off">&larr; prev</span>'
    next_link = f'<a href="{PAGES[idx + 1][0]}">next &rarr;</a>' if idx < len(PAGES) - 1 else '<span class="off">next &rarr;</span>'
    style = "" if not wide else "<style>.shell { max-width: 980px; }</style>"
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mock {idx + 1} - {html.escape(section)}: {html.escape(title)}</title>
<!-- The application's real stylesheet. These mocks deliberately do not carry a
     copy of it: a design change should show up here, not silently diverge. -->
<link rel="stylesheet" href="../apps/web/src/app/globals.css">
{style}
<style>
  /* Not part of the product. A review strip so the mocks can be walked in order. */
  .mock-bar {{
    position: sticky; top: 0; z-index: 10;
    display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
    padding: 8px 16px; font-size: 12px;
    background: #172b4d; color: #cfd8e6;
    border-bottom: 1px solid rgba(255,255,255,0.12);
  }}
  .mock-bar a {{ color: #9dc0ff; text-decoration: none; }}
  .mock-bar a:hover {{ text-decoration: underline; }}
  .mock-bar .off {{ opacity: 0.35; }}
  .mock-bar .tag {{
    background: rgba(255,255,255,0.12); border-radius: 3px;
    padding: 2px 7px; letter-spacing: 0.04em; text-transform: uppercase;
  }}
  .mock-bar .spacer {{ flex: 1; }}
</style>
</head>
<body>
<nav class="mock-bar">
  <span class="tag">{html.escape(section)}</span>
  <strong>{html.escape(title)}</strong>
  <span class="spacer"></span>
  <span>Mock {idx + 1} of {len(PAGES)}</span>
  {prev_link}
  <a href="index.html">index</a>
  {next_link}
</nav>
{body}
</body>
</html>
"""


def masthead(links, home="Meridian Status"):
    nav = "".join(f'<a href="{href}">{html.escape(text)}</a>' for text, href in links)
    return f'<header class="masthead"><h1>{html.escape(home)}</h1><nav>{nav}</nav></header>'


PUBLIC_NAV = [("Incident history", "mock-5.html"), ("Subscribe", "mock-6.html"), ("Support", "#")]
ADMIN_NAV = [
    ("Dashboard", "mock-9.html"), ("Components", "mock-10.html"), ("Incidents", "mock-12.html"),
    ("Subscribers", "mock-14.html"), ("Security", "mock-16.html"),
    ("API keys", "mock-13.html"), ("Audit", "mock-15.html"),
    ("View page", "mock-1.html"),
]


def admin_shell(inner):
    nav = "".join(f'<a href="{href}">{html.escape(text)}</a>' for text, href in ADMIN_NAV)
    return f"""<div class="shell">
<header class="masthead"><h1><a href="mock-9.html" style="color:inherit;text-decoration:none">Admin</a></h1>
<nav>{nav}</nav></header>
<p class="small muted">Signed in as ada@meridian.example (owner)</p>
{inner}
</div>"""


FOOTER = ('<footer class="site"><p>Machine-readable status: '
          '<a href="#">/api/v1/summary</a></p></footer>')

# --------------------------------------------------------------- shared data

COMPONENTS_HEALTHY = (
    group("Core platform")
    + component("API", "REST and GraphQL endpoints", "operational", 1, [(41, "degraded_performance", 3)])
    + component("Web application", "app.meridian.example", "operational", 2)
    + component("Authentication", "Sign-in and token issuance", "operational", 3)
    + group("Data and jobs")
    + component("Database", "Primary Postgres cluster", "operational", 4, [(36, "partial_outage", 2.5)])
    + component("Background jobs", "Async processing and scheduled work", "operational", 5)
    + component("Search index", "Full-text search", "operational", 6, [(22, "degraded_performance", 6), (23, "degraded_performance", 4)])
    + group("Edge")
    + component("CDN", "Static assets and media", "operational", 7)
    + component("Webhooks", "Outbound event delivery", "operational", 8, [(11, "degraded_performance", 2)])
)

COMPONENTS_DEGRADED = (
    group("Core platform")
    + component("API", "REST and GraphQL endpoints", "partial_outage", 1, [(0, "partial_outage", 1.5), (41, "degraded_performance", 3)])
    + component("Web application", "app.meridian.example", "operational", 2)
    + component("Authentication", "Sign-in and token issuance", "operational", 3)
    + group("Data and jobs")
    + component("Database", "Primary Postgres cluster", "operational", 4, [(36, "partial_outage", 2.5)])
    + component("Background jobs", "Async processing and scheduled work", "operational", 5)
    + component("Search index", "Full-text search", "operational", 6, [(22, "degraded_performance", 6), (23, "degraded_performance", 4)])
    + group("Edge")
    + component("CDN", "Static assets and media", "operational", 7)
    + component("Webhooks", "Outbound event delivery", "degraded_performance", 8, [(0, "degraded_performance", 1.5), (11, "degraded_performance", 2)])
)

COMPONENTS_MAINTENANCE = (
    group("Core platform")
    + component("API", "REST and GraphQL endpoints", "operational", 1, [(41, "degraded_performance", 3)])
    + component("Web application", "app.meridian.example", "operational", 2)
    + component("Authentication", "Sign-in and token issuance", "operational", 3)
    + group("Data and jobs")
    + component("Database", "Primary Postgres cluster", "under_maintenance", 4, [(0, "under_maintenance", 1.5), (36, "partial_outage", 2.5)])
    + component("Background jobs", "Async processing and scheduled work", "under_maintenance", 5, [(0, "under_maintenance", 1.5)])
    + component("Search index", "Full-text search", "operational", 6, [(22, "degraded_performance", 6)])
    + group("Edge")
    + component("CDN", "Static assets and media", "operational", 7)
    + component("Webhooks", "Outbound event delivery", "operational", 8, [(11, "degraded_performance", 2)])
)


def update(status, when, body):
    return (f'<div class="update"><div class="head">{status}'
            f'<span class="time">{when}</span></div><p>{body}</p></div>')


INCIDENT_UPDATES = (
    update("Monitoring", "19 Aug 2026, 15:24 UTC",
           "The configuration change has been rolled back and error rates have returned to baseline. "
           "We are monitoring for a further 30 minutes before calling this resolved.")
    + update("Identified", "19 Aug 2026, 14:52 UTC",
             "A configuration change deployed at 14:30 UTC is rejecting a subset of authenticated API "
             "requests. We are rolling it back now. Webhook deliveries queued during this window will be "
             "retried automatically once the API recovers.")
    + update("Investigating", "19 Aug 2026, 14:38 UTC",
             "We are investigating elevated error rates on the API. Some requests are returning 500 "
             "responses. Web application sign-in is unaffected.")
)


def incident_article(title, impact, updates, link=True, meta=None):
    heading = (f'<a href="mock-4.html">{html.escape(title)}</a>' if link else html.escape(title))
    scheduled = f'<p class="small muted">{meta}</p>' if meta else ""
    return (f'<article class="incident"><div class="row" style="justify-content: space-between">'
            f'<h3>{heading}</h3><span class="impact" data-impact="{impact}">{impact}</span></div>'
            f'{scheduled}{updates}</article>')


ACTIVE_INCIDENT = incident_article("Elevated API error rates", "major", INCIDENT_UPDATES)

MAINTENANCE_ACTIVE = incident_article(
    "Database primary upgrade", "maintenance",
    update("In Progress", "19 Aug 2026, 22:04 UTC",
           "The upgrade is underway. Writes are briefly unavailable; reads are being served from a replica."),
    meta="Scheduled 19 Aug 2026, 22:00 UTC until 19 Aug 2026, 23:30 UTC")

MAINTENANCE_UPCOMING = incident_article(
    "Search index rebuild", "maintenance",
    update("Scheduled", "18 Aug 2026, 09:12 UTC",
           "We will rebuild the search index. Search results may be incomplete for up to 40 minutes. "
           "No other component is affected."),
    meta="Scheduled 26 Aug 2026, 02:00 UTC until 26 Aug 2026, 03:00 UTC")

# ---------------------------------------------------------------- the mocks

def public_page(indicator, description, updated, banner_extra, components, extras=""):
    return f"""<main class="shell">
{masthead(PUBLIC_NAV)}
<section class="banner" data-indicator="{indicator}">
  <h2>{html.escape(description)}</h2>
  <span class="meta">Updated {updated}</span>
</section>
{banner_extra}
<section class="card">
  <header><span>Components</span><span class="small muted">90-day uptime</span></header>
  {components}
</section>
{extras}
{FOOTER}
</main>"""


files = {}

files["mock-1.html"] = public_page(
    "none", "All Systems Operational", "19 Aug 2026, 09:14 UTC", "", COMPONENTS_HEALTHY,
    extras='<section class="card"><header>Scheduled maintenance</header>' + MAINTENANCE_UPCOMING + "</section>")

files["mock-2.html"] = public_page(
    "major", "Partial System Outage", "19 Aug 2026, 15:24 UTC",
    '<section class="card"><header>Active incidents</header>' + ACTIVE_INCIDENT + "</section>",
    COMPONENTS_DEGRADED)

files["mock-3.html"] = public_page(
    "maintenance", "Scheduled Maintenance In Progress", "19 Aug 2026, 22:06 UTC",
    '<section class="card"><header>Maintenance in progress</header>' + MAINTENANCE_ACTIVE + "</section>",
    COMPONENTS_MAINTENANCE)

files["mock-4.html"] = f"""<main class="shell">
<header class="masthead"><h1><a href="mock-2.html" style="color:inherit;text-decoration:none">Meridian Status</a></h1>
<nav><a href="mock-5.html">Incident history</a></nav></header>
<section class="card">
{incident_article("Elevated API error rates", "major", INCIDENT_UPDATES, link=False)}
</section>
<p class="small muted">Affected components: API, Webhooks. Short link:
<code>sl_x7f2k9</code></p>
{FOOTER}
</main>"""

HISTORY = (
    incident_article("Elevated API error rates", "major",
                     update("Monitoring", "19 Aug 2026, 15:24 UTC",
                            "The configuration change has been rolled back and error rates have returned to baseline."))
    + incident_article("Search results delayed", "minor",
                       update("Resolved", "12 Aug 2026, 11:07 UTC",
                              "The index rebuild finished and search latency is back to normal. No data was lost."))
    + incident_article("Storage migration", "maintenance",
                       update("Completed", "5 Aug 2026, 04:41 UTC",
                              "The migration completed ahead of schedule. All services are operating normally."),
                       meta="Scheduled 5 Aug 2026, 02:00 UTC until 5 Aug 2026, 06:00 UTC")
    + incident_article("Webhook delivery backlog", "minor",
                       update("Resolved", "28 Jul 2026, 19:15 UTC",
                              "The backlog has drained. Every queued delivery was retried; none were dropped."))
    + incident_article("Authentication outage", "critical",
                       update("Postmortem", "16 Jul 2026, 10:00 UTC",
                              "Full write-up published. Root cause was an expired intermediate certificate that "
                              "our monitoring did not cover. Certificate expiry is now alerted on at 30 days."))
)

files["mock-5.html"] = f"""<main class="shell">
<header class="masthead"><h1><a href="mock-1.html" style="color:inherit;text-decoration:none">Meridian Status</a></h1>
<nav><a href="mock-1.html">Current status</a></nav></header>
<section class="card">
  <header>Incident history</header>
  {HISTORY}
</section>
<div class="row" style="justify-content: space-between">
  <span></span>
  <span class="small muted">Page 1 of 4</span>
  <a class="button secondary" href="#">Older</a>
</div>
{FOOTER}
</main>"""

COMPONENT_OPTIONS = "".join(
    f"<option>{n}</option>" for n in
    ["API", "Web application", "Authentication", "Database", "Background jobs", "Search index", "CDN", "Webhooks"])

files["mock-6.html"] = f"""<main class="shell">
{masthead([("Current status", "mock-1.html")])}
<section class="card">
  <header>Subscribe to updates</header>
  <div class="body">
    <form class="stack" onsubmit="return false">
      <div class="row">
        <label><input type="radio" name="kind" checked> Email</label>
        <label><input type="radio" name="kind"> Webhook</label>
      </div>
      <div>
        <label for="endpoint">Email address</label>
        <input id="endpoint" type="email" placeholder="you@example.com" value="ada@example.com">
      </div>
      <div>
        <label for="components">Components (none selected means all)</label>
        <select id="components" multiple size="6">{COMPONENT_OPTIONS}</select>
      </div>
      <div><button type="submit">Subscribe</button></div>
    </form>
  </div>
</section>
<p class="small muted">Email subscriptions require confirmation. Webhook subscriptions are signed with
HMAC-SHA256; the signing secret is shown once, when the subscription is created.</p>
{FOOTER}
</main>"""

files["mock-7.html"] = f"""<main class="shell">
<section class="card">
  <header>Subscription confirmation</header>
  <div class="body stack">
    <div class="notice success">Confirmed. You will receive updates for the components you selected.</div>
    <a href="mock-1.html">Back to the status page</a>
  </div>
</section>
</main>"""

files["mock-8.html"] = """<main class="shell" style="max-width: 420px">
<section class="card">
  <header>Sign in</header>
  <div class="body">
    <form class="stack" onsubmit="return false">
      <div>
        <label for="email">Email</label>
        <input id="email" type="email" value="ada@meridian.example">
      </div>
      <div>
        <label for="password">Password</label>
        <input id="password" type="password" value="............">
      </div>
      <div><button type="submit">Sign in</button></div>
      <div class="notice error">Those credentials are not valid.</div>
    </form>
  </div>
</section>
<p class="small muted">One generic message covers every credential failure, so the form cannot be used to
discover which addresses are registered.</p>
</main>"""

def incident_row(name, status, impact, started):
    return (f'<tr><td><a href="mock-12.html">{html.escape(name)}</a></td>'
            f'<td>{status}</td><td>{impact}</td>'
            f'<td class="small muted">{started}</td></tr>')


INCIDENT_TABLE_HEAD = ("<table><thead><tr><th>Name</th><th>Status</th><th>Impact</th>"
                       "<th>Started</th></tr></thead><tbody>")

STATUS_SELECT_OPTIONS = "".join(
    f'<option{" selected" if s == "partial_outage" else ""}>{STATUS_LABEL[s]}</option>'
    for s in ["operational", "under_maintenance", "degraded_performance", "partial_outage", "major_outage"])


def status_select(selected):
    opts = "".join(
        f'<option{" selected" if s == selected else ""}>{STATUS_LABEL[s]}</option>'
        for s in ["operational", "under_maintenance", "degraded_performance", "partial_outage", "major_outage"])
    return f'<select style="max-width:220px">{opts}</select>'


COMPONENT_CONTROL_ROWS = "".join(
    f"<tr><td>{name}</td><td style='width:240px'>{status_select(status)}</td></tr>"
    for name, status in [
        ("API", "partial_outage"), ("Web application", "operational"), ("Authentication", "operational"),
        ("Database", "operational"), ("Background jobs", "operational"), ("Search index", "operational"),
        ("CDN", "operational"), ("Webhooks", "degraded_performance")])

files["mock-9.html"] = admin_shell(f"""
<section class="banner" data-indicator="major">
  <h2>Partial System Outage</h2>
  <span class="meta">3 notification(s) queued</span>
</section>
<section class="card">
  <header><span>Open incidents</span><a class="button" href="mock-11.html">New incident</a></header>
  {INCIDENT_TABLE_HEAD}
  {incident_row("Elevated API error rates", "monitoring", "major", "19 Aug 2026, 14:38 UTC")}
  {incident_row("Search index rebuild", "scheduled", "maintenance", "26 Aug 2026, 02:00 UTC")}
  </tbody></table>
</section>
<section class="card">
  <header>Component status</header>
  <div class="body">
    <div class="stack">
      <table><tbody>{COMPONENT_CONTROL_ROWS}</tbody></table>
    </div>
  </div>
</section>""")

files["mock-10.html"] = admin_shell(f"""
<section class="card">
  <header>Add a component</header>
  <div class="body">
    <form class="stack" onsubmit="return false">
      <div><label for="name">Name</label><input id="name" type="text" placeholder="Notification service"></div>
      <div><label for="desc">Description (optional)</label><input id="desc" type="text"></div>
      <div><button type="submit" disabled>Add component</button></div>
    </form>
  </div>
</section>
<section class="card">
  <header>Components (8)</header>
  <div class="body">
    <div class="stack">
      <table><tbody>{COMPONENT_CONTROL_ROWS}</tbody></table>
    </div>
  </div>
</section>""")

files["mock-11.html"] = admin_shell(f"""
<section class="card">
  <header>Open a new incident</header>
  <div class="body">
    <form class="stack" onsubmit="return false">
      <div><label for="title">Title</label>
        <input id="title" type="text" value="Elevated API error rates"></div>
      <div class="row">
        <div style="flex:1"><label for="st">Status</label>
          <select id="st"><option>investigating</option><option>identified</option><option>monitoring</option></select></div>
        <div style="flex:1"><label for="im">Impact</label>
          <select id="im"><option>none</option><option>minor</option><option selected>major</option><option>critical</option></select></div>
      </div>
      <div>
        <label for="body">First update</label>
        <textarea id="body">We are investigating elevated error rates on the API. Some requests are returning 500 responses. Web application sign-in is unaffected.</textarea>
        <p class="small muted">A restricted Markdown subset is supported: **bold**, _italic_, `code`, lists,
        and http(s) links.</p>
      </div>
      <div class="row">
        <div style="flex:1"><label for="cmp">Affected components</label>
          <select id="cmp" multiple size="6">{COMPONENT_OPTIONS}</select></div>
        <div style="flex:1"><label for="cs">Set those components to</label>
          <select id="cs"><option>Leave unchanged</option>{STATUS_SELECT_OPTIONS}</select></div>
      </div>
      <label><input type="checkbox" checked> Notify subscribers</label>
      <div><button type="submit">Publish incident</button></div>
    </form>
  </div>
</section>""")

files["mock-12.html"] = admin_shell(f"""
<section class="card">
  <header>Post an update</header>
  <div class="body">
    <form class="stack" onsubmit="return false">
      <div class="row">
        <div style="flex:1"><label for="st2">Status</label>
          <select id="st2"><option>investigating</option><option>identified</option>
          <option selected>monitoring</option><option>resolved</option><option>postmortem</option></select></div>
        <div style="flex:1"><label for="im2">Impact</label>
          <select id="im2"><option>none</option><option>minor</option><option selected>major</option><option>critical</option></select></div>
      </div>
      <div><label for="upd">Update</label>
        <textarea id="upd" placeholder="What changed since the last update?"></textarea></div>
      <div class="row">
        <label><input type="checkbox" checked> Notify subscribers</label>
        <label><input type="checkbox"> Allow reopening</label>
      </div>
      <div><button type="submit" disabled>Post update</button></div>
      <div class="notice error">Moving from "resolved" back to "monitoring" reopens this incident.
      Set reopen=true to confirm.</div>
    </form>
  </div>
</section>
<section class="card">
  <header>Timeline</header>
  {incident_article("Elevated API error rates", "major", INCIDENT_UPDATES, link=False)}
</section>""")

SCOPES = [
    ("status:read", "Read the public status summary.", True),
    ("components:read", "List components and their current status.", True),
    ("components:write", "Create, update, reorder and delete components.", False),
    ("incidents:read", "Read incidents and their update history.", True),
    ("incidents:write", "Open incidents, post updates and resolve them.", True),
    ("maintenances:read", "Read scheduled maintenance windows.", True),
    ("maintenances:write", "Schedule, start, and complete maintenance windows.", False),
    ("subscribers:read", "List subscribers (contact details are redacted).", False),
    ("subscribers:write", "Add and remove subscribers.", False),
    ("audit:read", "Read the audit log.", False),
]
SCOPE_BOXES = "".join(
    f'<label style="font-weight:400"><input type="checkbox"{" checked" if on else ""}> '
    f'<code>{s}</code> <span class="muted small">{html.escape(d)}</span></label>'
    for s, d, on in SCOPES)

KEY_ROWS = "".join(
    f"<tr><td>{n}</td><td><code>spk_{p}_...</code></td><td class='small'>{s}</td>"
    f"<td class='small muted'>{u}</td><td class='small'>{st}</td></tr>"
    for n, p, s, u, st in [
        ("mcp-oncall", "vofqr81hmu39", "incidents:read, incidents:write, status:read", "4 minutes ago", "active"),
        ("mcp-readonly", "jrs2set3kudh", "components:read, incidents:read, maintenances:read, status:read", "2 hours ago", "active"),
        ("grafana-probe", "a91mfk27bxq4", "status:read", "31 seconds ago", "active"),
        ("deploy-pipeline", "kc38wq0zpr51", "components:write, incidents:write", "6 days ago", "expired"),
        ("laptop-scratch", "n7dl2xv9tsae", "status:read", "never", "revoked"),
    ])

files["mock-13.html"] = admin_shell(f"""
<section class="card">
  <header>Issue an API key</header>
  <div class="body">
    <form class="stack" onsubmit="return false">
      <div><label for="kn">Name</label><input id="kn" type="text" value="mcp-oncall"></div>
      <div><label>Scopes</label><div class="stack" style="gap:4px">{SCOPE_BOXES}</div></div>
      <div><label for="exp">Expires in (days, blank for never)</label>
        <input id="exp" type="text" inputmode="numeric" value="90"></div>
      <div><button type="submit">Issue key</button></div>
      <div class="stack">
        <div class="notice success">Copy this token now. The server stores only a hash of it.</div>
        <code class="token">spk_vofqr81hmu39_TC0BOxk7Qm2ZaLpvR8dYs6WgN1jEfH4uKtc9MbXi3Aq</code>
      </div>
    </form>
  </div>
</section>
<section class="card">
  <header>Existing keys</header>
  <table><thead><tr><th>Name</th><th>Prefix</th><th>Scopes</th><th>Last used</th><th>State</th></tr></thead>
  <tbody>{KEY_ROWS}</tbody></table>
</section>""")

SUB_ROWS = "".join(
    f"<tr><td class='small'>{e}</td><td class='small'>{k}</td>"
    f"<td class='small'>{c}</td><td class='small muted'>{d}</td></tr>"
    for e, k, c, d in [
        ("a****@example.com", "email", "yes", "19 Aug 2026, 09:02 UTC"),
        ("https://hooks.example.com/...", "webhook", "yes", "18 Aug 2026, 16:44 UTC"),
        ("m*******@corp.example", "email", "yes", "17 Aug 2026, 11:30 UTC"),
        ("s****@partner.example", "email", "pending", "17 Aug 2026, 10:58 UTC"),
        ("https://ops.internal.example/...", "webhook", "yes", "14 Aug 2026, 08:21 UTC"),
        ("j***@example.org", "email", "yes", "11 Aug 2026, 20:03 UTC"),
    ])

files["mock-14.html"] = admin_shell(f"""
<section class="card">
  <header>Subscribers (1,284)</header>
  <div class="body small muted">Contact details are masked here and in the API. Managing a subscription is
  done by id; the full address is only used by the mailer.</div>
  <table><thead><tr><th>Endpoint</th><th>Kind</th><th>Confirmed</th><th>Added</th></tr></thead>
  <tbody>{SUB_ROWS}</tbody></table>
</section>""")

AUDIT = [
    ("19 Aug 2026, 15:24 UTC", "ada@meridian.example", "user", "incident.update", "inc_8zfy9q9d6v3dceng", "success"),
    ("19 Aug 2026, 15:24 UTC", "system", "system", "job.dispatch", "", "success"),
    ("19 Aug 2026, 14:52 UTC", "mcp-oncall", "api_key", "incident.update", "inc_8zfy9q9d6v3dceng", "success"),
    ("19 Aug 2026, 14:41 UTC", "mcp-readonly", "api_key", "authz.denied", "", "denied"),
    ("19 Aug 2026, 14:38 UTC", "ada@meridian.example", "user", "incident.create", "inc_8zfy9q9d6v3dceng", "success"),
    ("19 Aug 2026, 14:38 UTC", "ada@meridian.example", "user", "component.update", "cmp_abeaa1wcayrgbpq5", "success"),
    ("19 Aug 2026, 14:12 UTC", "anonymous", "anonymous", "rate_limit.exceeded", "", "denied"),
    ("19 Aug 2026, 13:07 UTC", "ada@meridian.example", "user", "apikey.create", "key_a9xtwqejhygbch4e", "success"),
    ("19 Aug 2026, 09:01 UTC", "anonymous", "anonymous", "subscriber.create", "sub_pkm3qgz97s6n", "success"),
    ("19 Aug 2026, 08:55 UTC", "anonymous", "anonymous", "subscriber.webhook.rejected", "", "denied"),
    ("18 Aug 2026, 22:40 UTC", "unknown", "anonymous", "auth.login", "", "denied"),
]
def audit_row(w, who, kind, action, target, outcome):
    tint = "" if outcome == "success" else ' style="color:var(--major)"'
    return (f"<tr><td class='small muted'>{w}</td>"
            f"<td class='small'>{who}<div class='muted'>{kind}</div></td>"
            f"<td class='small'><code>{action}</code></td>"
            f"<td class='small muted'>{target}</td>"
            f"<td class='small'{tint}>{outcome}</td></tr>")


AUDIT_ROWS = "".join(audit_row(*row) for row in AUDIT)

files["mock-15.html"] = admin_shell(f"""
<section class="card">
  <header>Audit log (most recent 200)</header>
  <table><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Outcome</th></tr></thead>
  <tbody>{AUDIT_ROWS}</tbody></table>
</section>
<p class="small muted">Denied attempts are recorded alongside successful ones. A burst of
<code>denied</code> rows against one API key is the signal that a leaked credential is being probed.</p>""")

files["mock-16.html"] = admin_shell("""
<section class="card">
  <header>Two-factor authentication</header>
  <div class="body">
    <form class="stack" onsubmit="return false">
      <p class="small muted">Add this to your authenticator, then enter the code it shows. Nothing changes about how
      you sign in until you do -- so a scan that did not save cannot lock you out.</p>
      <div>
        <label>Setup key (manual entry)</label>
        <code class="token">RGIF 54XF 3CX3 FF3G LPKW PZQZ K2Q3 E6V6</code>
      </div>
      <div>
        <label>Provisioning URI</label>
        <code class="token">otpauth://totp/Meridian%20Status:ada%40meridian.example?secret=RGIF54XF3CX3FF3GLPKWPZQZK2Q3E6V6&amp;issuer=Meridian+Status&amp;algorithm=SHA1&amp;digits=6&amp;period=30</code>
      </div>
      <div>
        <label for="ac">Code from your authenticator</label>
        <input id="ac" type="text" inputmode="numeric" maxlength="10" value="641965">
      </div>
      <div class="row">
        <button type="submit">Turn on two-factor authentication</button>
        <button type="button" class="secondary">Cancel</button>
      </div>
    </form>
  </div>
</section>

<section class="card">
  <header>Recovery codes</header>
  <div class="body stack">
    <div class="notice success">Save these now -- each works once, and they are the only way in if you lose the device.</div>
    <code class="token">CEZHL-PXWKQ-TQAEP-54YOD
7JKN2-QVX3M-BD9WS-HGZ4T
M2PQR-4XKDV-9SNTA-WYE7C
XQ3JD-KM8VZ-P2RWN-5TFHB
9WSDK-3ZQNM-XTVYJ-6PA2R</code>
  </div>
</section>

<section class="card">
  <header>Password</header>
  <div class="body">
    <form class="stack" onsubmit="return false">
      <div><label for="cp">Current password</label><input id="cp" type="password" value="............"></div>
      <div><label for="np">New password</label><input id="np" type="password" value="....................">
        <p class="small muted">At least 12 characters. Length beats punctuation.</p></div>
      <div><button type="submit">Change password</button></div>
      <div class="notice success">Password changed. Your other sessions have been signed out.</div>
    </form>
  </div>
</section>""")

files["mock-17.html"] = """<main class="shell narrow">
<section class="card">
  <header>Sign in</header>
  <div class="body">
    <form class="stack" onsubmit="return false">
      <p class="small muted">Enter the six-digit code from your authenticator, or one of your recovery codes.</p>
      <div>
        <label for="code">Verification code</label>
        <input id="code" type="text" inputmode="numeric" autocomplete="one-time-code" value="379750">
      </div>
      <div class="row">
        <button type="submit">Verify</button>
        <button type="button" class="secondary">Start again</button>
      </div>
      <div class="notice error">That code is not valid.</div>
    </form>
  </div>
</section>
<p class="small muted">The password step returned a challenge and no session cookie. Until this code is accepted
there is no session at all -- there is no partially-authenticated state to steal.</p>
</main>"""

# ------------------------------------------------------------------- write

for name, body in files.items():
    wide = name in {"mock-13.html", "mock-14.html", "mock-15.html"}
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as fh:
        fh.write(shell(name, body, wide=wide))

cards = "".join(
    f'<a class="mock-card" href="{n}"><span class="tag">{s}</span>'
    f'<strong>{html.escape(t)}</strong><span class="muted small">{n}</span></a>'
    for n, s, t in PAGES)

with open(os.path.join(OUT, "index.html"), "w", encoding="utf-8") as fh:
    fh.write(f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>StatusPage screen mocks</title>
<link rel="stylesheet" href="../apps/web/src/app/globals.css">
<style>
  .grid {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }}
  .mock-card {{
    display: flex; flex-direction: column; gap: 6px;
    padding: 14px 16px; text-decoration: none; color: inherit;
    background: var(--bg); border: 1px solid var(--border);
    border-radius: var(--radius); box-shadow: var(--shadow);
  }}
  .mock-card:hover {{ border-color: var(--brand); }}
  .mock-card .tag {{
    font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-muted);
  }}
</style>
</head>
<body>
<main class="shell" style="max-width: 900px">
  <header class="masthead"><h1>Screen mocks</h1></header>
  <p class="muted">Static previews of every screen, styled with the application's real
  <code>globals.css</code> rather than a copy of it. Open any one and use the strip at the top to
  step through them. They follow a single scenario: a healthy page, an API incident opening and
  being worked, and the console the operator does it from.</p>
  <div class="grid">{cards}</div>
  <footer class="site"><p>These files render nothing dynamic and reach no network.</p></footer>
</main>
</body>
</html>
""")

print(f"wrote {len(files) + 1} files to {OUT}")
