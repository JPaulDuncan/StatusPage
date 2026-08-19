"""Generate the "Console" alternative design.

The status page as an operations instrument: dense, monospaced, dark by
default. Aimed at the reader who wants data rather than reassurance.
"""
import html
import os
import random

OUT = os.path.dirname(os.path.abspath(__file__))

PAGES = [
    ("mock-1.html", "Status - all operational"),
    ("mock-2.html", "Status - major incident"),
    ("mock-3.html", "Incident detail"),
    ("mock-4.html", "History"),
    ("mock-5.html", "Subscribe"),
    ("mock-6.html", "Operator console"),
]
INDEX = {name: i for i, (name, _) in enumerate(PAGES)}

GLYPH = {"ok": "●", "warn": "◐", "partial": "◑", "down": "✕", "maint": "⚙"}
LABEL = {"ok": "operational", "warn": "degraded", "partial": "partial", "down": "outage", "maint": "maintenance"}

# Uptime weighting, matching lib/domain/uptime.ts: degraded still counts as up,
# partial counts half, maintenance is excluded entirely.
WEIGHT = {"ok": 1.0, "warn": 1.0, "partial": 0.5, "down": 0.0, "maint": None}


def bars(seed, events=()):
    """90 daily bars plus the uptime they imply."""
    rng = random.Random(seed)
    days = [("ok", 24.0)] * 90
    for ago, state, hours in events:
        days[89 - ago] = (state, float(hours))
    for i, (state, _) in enumerate(days):
        if state == "ok" and rng.random() < 0.03:
            days[i] = ("warn", round(rng.uniform(0.5, 4), 1))

    counted = weighted = 0.0
    out = []
    for i, (state, hours) in enumerate(days):
        w = WEIGHT[state]
        if w is None:
            counted += 24 - hours
            weighted += 24 - hours
        else:
            counted += 24
            weighted += (24 - hours) + hours * w
        ago = 89 - i
        when = "today" if ago == 0 else f"{ago}d ago"
        pct = "100%" if state == "ok" else f"{((24 - hours) + hours * (w or 0)) / 24 * 100:.1f}%"
        out.append(f'<i data-s="{state}" title="{when} &middot; {pct}"></i>')

    return "".join(out), (weighted / counted * 100 if counted else 0)


def spark(seed, state):
    """A 40-point latency trace. Real enough to read, not pretending to be data."""
    rng = random.Random(seed * 31)
    base = {"ok": 42, "warn": 120, "partial": 260, "down": 480, "maint": 60}[state]
    pts = []
    value = base
    for i in range(40):
        value += rng.uniform(-base * 0.16, base * 0.16)
        value = max(base * 0.55, min(base * 1.7, value))
        pts.append(value)
    lo, hi = min(pts), max(pts)
    span = (hi - lo) or 1
    coords = " ".join(f"{i * (120 / 39):.1f},{20 - (v - lo) / span * 17:.1f}" for i, v in enumerate(pts))
    return (
        f'<svg class="spark" viewBox="0 0 120 22" preserveAspectRatio="none" aria-hidden="true">'
        f'<rect x="0" y="0" width="120" height="22"/><polyline points="{coords}"/></svg>'
    ), int(sum(pts[-6:]) / 6)


def service(name, desc, state, seed, events=()):
    bar_html, pct = bars(seed, events)
    spark_svg, latency = spark(seed, state)
    return f"""
<div>
  <div class="svc" data-s="{state}">
    <span class="glyph">{GLYPH[state]}</span>
    <span class="name">{html.escape(name)}<small>{html.escape(desc)}</small></span>
    <span class="state">{LABEL[state]}</span>
    <span class="lat">{latency}ms</span>
    {spark_svg}
  </div>
  <div class="bars">{bar_html}</div>
  <div class="barlegend"><span>90d</span><span class="mono">{pct:.3f}% uptime</span><span>now</span></div>
</div>"""


def group(title):
    return f'<div class="grp">{html.escape(title)}</div>'


SCRIPT = """<script>
  // Three small pieces of behaviour, all of them load-bearing.

  // 1. A clock that ticks. On a status page the age of the data is part of the
  //    data: "updated 4s ago" and "updated 40 minutes ago" mean very different
  //    things, and a static timestamp cannot tell you which you are looking at.
  const since = Date.now();
  const age = document.querySelector('[data-age]');
  if (age) setInterval(() => {
    const s = Math.floor((Date.now() - since) / 1000);
    age.textContent = s < 60 ? s + 's ago' : Math.floor(s / 60) + 'm ago';
  }, 1000);

  // 2. Count the headline uptime up on arrival. Note which way the dependency
  //    runs: the correct figure is already in the markup and this only animates
  //    towards it. Rendering "0%" and relying on script to correct it would
  //    mean a page claiming total unavailability whenever JavaScript is
  //    blocked, slow or broken -- not a cosmetic failure on a status page.
  const motionOk = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.querySelectorAll('[data-count]').forEach((el) => {
    const target = parseFloat(el.dataset.count);
    if (!motionOk) return;
    // Counts from 97% of the figure, not from zero, over 420ms.
    //
    // Status pages get screenshotted constantly -- into Slack, into tickets,
    // into incident reviews -- and a capture taken mid-animation is a capture
    // of whatever number happened to be on screen. Counting up from zero
    // produced frames reading "36.277% uptime", which is not a number anyone
    // should be able to paste anywhere. Starting near the target means every
    // frame is plausible, and the effect still draws the eye.
    const from = target * 0.97;
    const started = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - started) / 420);
      const eased = 1 - Math.pow(1 - t, 3);
      el.textContent = (from + (target - from) * eased).toFixed(3) + '%';
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });

  // 3. Keyboard shortcuts, because the audience for this design lives on them.
  addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select')) return;
    const go = { s: 'mock-1.html', h: 'mock-4.html', b: 'mock-5.html', c: 'mock-6.html' }[e.key];
    if (go) location.href = go;
    if (e.key === '?') alert('s status  h history  b subscribe  c console');
  });
</script>"""


def shell(filename, body, state="ok"):
    idx = INDEX[filename]
    title = PAGES[idx][1]
    prev = f'<a href="{PAGES[idx-1][0]}">prev</a>' if idx > 0 else '<span class="faint">prev</span>'
    nxt = f'<a href="{PAGES[idx+1][0]}">next</a>' if idx < len(PAGES) - 1 else '<span class="faint">next</span>'

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Console &middot; {html.escape(title)}</title>
<link rel="stylesheet" href="styles.css">
<style>
  .review {{
    display:flex; gap:14px; align-items:center; flex-wrap:wrap;
    padding:7px 20px; font-family:var(--mono); font-size:11px;
    background:var(--bg-inset); border-bottom:1px solid var(--line); color:var(--text-faint);
  }}
  .review a {{ color:var(--maint); text-decoration:none; }}
  .review .sp {{ flex:1; }}
</style>
</head>
<body data-state="{state}">
<div class="review">
  <b>CONSOLE</b><span>{html.escape(title)}</span>
  <span class="sp"></span>
  <span>{idx + 1}/{len(PAGES)}</span>{prev}<a href="index.html">index</a>{nxt}
</div>

<header class="top">
  <div class="top-inner">
    <span class="brand"><b>meridian</b><span>/status</span></span>
    <svg class="pulse{' is-down' if state in ('down', 'partial') else ''}" viewBox="0 0 54 14" aria-hidden="true">
      <polyline class="pulse-run" points="0,7 10,7 13,2 16,12 19,7 30,7 33,4 36,10 39,7 54,7"/>
    </svg>
    <nav>
      <a href="mock-1.html">Status</a>
      <a href="mock-4.html">History</a>
      <a href="mock-5.html">Subscribe</a>
      <a href="mock-6.html">Console</a>
    </nav>
  </div>
</header>

<main class="wrap">
{body}
<footer class="foot">
  <span>JSON: <a href="#">/api/v1/summary</a></span>
  <span>Webhooks: HMAC-SHA256, timestamped</span>
  <span>Press <kbd>?</kbd> for shortcuts</span>
</footer>
</main>

{SCRIPT}
</body>
</html>
"""


HEALTHY = (
    group("core platform")
    + service("api", "REST and GraphQL", "ok", 1, [(41, "warn", 3)])
    + service("web", "app.meridian.example", "ok", 2, [])
    + service("auth", "sign-in and tokens", "ok", 3, [])
    + group("data and jobs")
    + service("postgres", "primary cluster", "ok", 4, [(36, "partial", 2.5)])
    + service("workers", "async processing", "ok", 5, [])
    + service("search", "full-text index", "ok", 6, [(22, "warn", 6)])
    + group("edge")
    + service("cdn", "static assets", "ok", 7, [])
    + service("webhooks", "outbound delivery", "ok", 8, [(11, "warn", 2)])
)

DEGRADED = (
    group("core platform")
    + service("api", "REST and GraphQL", "partial", 1, [(0, "partial", 1.5), (41, "warn", 3)])
    + service("web", "app.meridian.example", "ok", 2, [])
    + service("auth", "sign-in and tokens", "ok", 3, [])
    + group("data and jobs")
    + service("postgres", "primary cluster", "ok", 4, [(36, "partial", 2.5)])
    + service("workers", "async processing", "warn", 5, [(0, "warn", 1.2)])
    + service("search", "full-text index", "ok", 6, [(22, "warn", 6)])
    + group("edge")
    + service("cdn", "static assets", "ok", 7, [])
    + service("webhooks", "outbound delivery", "warn", 8, [(0, "warn", 1.5), (11, "warn", 2)])
)

LEGEND = (
    '<div class="legend">'
    + "".join(
        f'<span data-s="{s}"><b>{GLYPH[s]}</b> {LABEL[s]}</span>'
        for s in ["ok", "warn", "partial", "down", "maint"]
    )
    + "</div>"
)


def headline(state, text, sub, uptime, incidents):
    return f"""
<section class="headline" data-state="{state}">
  <span class="dot"></span>
  <div>
    <h1>{html.escape(text)}</h1>
    <div class="sub">{sub} &middot; checked <span data-age>just now</span></div>
  </div>
  <div class="right">
    <b data-count="{uptime}">{uptime:.3f}%</b>
    90-day uptime &middot; {incidents}
  </div>
</section>"""


TIMELINE = """
<ul class="tl">
  <li><span class="what" data-s="warn">monitoring</span><span class="when">15:24:06Z</span>
    <p>Rollback complete. Error rate back to baseline (0.02%). Holding for 30 minutes before resolving.</p></li>
  <li><span class="what" data-s="partial">identified</span><span class="when">14:52:41Z</span>
    <p>Config change deployed 14:30Z rejects a subset of authenticated requests. Rolling back. Webhook
       deliveries queued in this window retry automatically.</p></li>
  <li><span class="what" data-s="down">investigating</span><span class="when">14:38:12Z</span>
    <p>Elevated 5xx on api. Sign-in unaffected. Paging the on-call for platform.</p></li>
</ul>"""


def incident_block(live=True, timeline=TIMELINE):
    return f"""
<article class="inc{' live' if live else ''}">
  <h3><a href="mock-3.html">Elevated API error rates</a></h3>
  <div class="meta">
    <span class="tag" data-s="partial">major</span>
    <span>inc_sfv023jzr08exgmy</span>
    <span>opened 14:38:12Z</span>
    <span>46m elapsed</span>
    <span>affects: api, webhooks</span>
  </div>
  {timeline}
</article>"""


SIDE_OK = """
<aside>
  <div class="panel">
    <h2>signals</h2>
    <div class="kpis">
      <div class="kpi"><b data-s="ok">0</b><span>open incidents</span></div>
      <div class="kpi"><b>1</b><span>scheduled</span></div>
      <div class="kpi"><b>41ms</b><span>p50 api</span></div>
      <div class="kpi"><b>184ms</b><span>p99 api</span></div>
    </div>
  </div>
  <div class="panel">
    <h2>next window</h2>
    <div class="pad">
      <div class="mono tiny dim">26 Aug 02:00Z &rarr; 03:00Z</div>
      <div style="margin-top:6px"><b>Search index rebuild</b></div>
      <p class="dim tiny" style="margin:6px 0 0">Search results may be incomplete for up to 40 minutes.
      No other component affected.</p>
    </div>
  </div>
  <div class="panel">
    <h2>integrations</h2>
    <div class="pad stack tiny mono dim">
      <div><a href="#">GET /api/v1/summary</a></div>
      <div><a href="#">GET /api/v1/incidents/unresolved</a></div>
      <div><a href="#">POST /api/v1/subscribers</a> &mdash; webhook</div>
      <div><a href="#">MCP</a> &mdash; 6 read tools</div>
    </div>
  </div>
</aside>"""

SIDE_DOWN = """
<aside>
  <div class="panel">
    <h2>signals</h2>
    <div class="kpis">
      <div class="kpi"><b data-s="down">1</b><span>open incidents</span></div>
      <div class="kpi"><b>46m</b><span>elapsed</span></div>
      <div class="kpi"><b data-s="partial">312ms</b><span>p50 api</span></div>
      <div class="kpi"><b data-s="down">4.1%</b><span>5xx rate</span></div>
    </div>
  </div>
  <div class="panel">
    <h2>blast radius</h2>
    <div class="pad stack tiny">
      <div class="row" style="gap:8px"><span class="glyph" data-s="partial">◑</span><span>api</span>
        <span class="faint mono" style="margin-left:auto">partial</span></div>
      <div class="row" style="gap:8px"><span class="glyph" data-s="warn">◐</span><span>webhooks</span>
        <span class="faint mono" style="margin-left:auto">queued 1.2k</span></div>
      <div class="row" style="gap:8px"><span class="glyph" data-s="warn">◐</span><span>workers</span>
        <span class="faint mono" style="margin-left:auto">backlog</span></div>
      <div class="faint tiny" style="margin-top:4px">Sign-in, CDN and the dashboard are unaffected.</div>
    </div>
  </div>
  <div class="panel">
    <h2>notifications</h2>
    <div class="pad stack tiny mono dim">
      <div>1,284 subscribers</div>
      <div>3 updates sent</div>
      <div class="faint">next update by 15:55Z</div>
    </div>
  </div>
</aside>"""


files = {}

files["mock-1.html"] = (
    headline("ok", "All systems operational", "8 components &middot; 0 open incidents", 99.981, "1 scheduled window")
    + f"""
<div class="cols">
  <div>
    <div class="panel settle">
      <h2><span>components</span><span>latency &middot; 90d</span></h2>
      {HEALTHY}
      {LEGEND}
    </div>
  </div>
  {SIDE_OK}
</div>"""
)

files["mock-2.html"] = (
    headline("partial", "Partial outage", "8 components &middot; 1 open incident", 99.94, "2 affected")
    + f"""
<div class="cols">
  <div>
    <div class="panel settle">
      <h2><span>open</span><span data-s="down">live</span></h2>
      {incident_block()}
    </div>
    <div class="panel settle">
      <h2><span>components</span><span>latency &middot; 90d</span></h2>
      {DEGRADED}
      {LEGEND}
    </div>
  </div>
  {SIDE_DOWN}
</div>"""
)

files["mock-3.html"] = (
    headline("partial", "Elevated API error rates", "inc_sfv023jzr08exgmy &middot; major", 99.94, "monitoring")
    + f"""
<div class="cols">
  <div>
    <div class="panel">
      <h2><span>timeline</span><span>3 updates</span></h2>
      {incident_block(live=True)}
    </div>
    <div class="panel">
      <h2>impact window</h2>
      <div class="pad stack">
        <div class="row mono tiny">
          <span class="faint">first seen</span><span>14:38:12Z</span>
          <span class="faint">identified</span><span>+14m29s</span>
          <span class="faint">mitigated</span><span>+45m54s</span>
        </div>
        <div class="bars" style="padding:0">{bars(99, [(0, 'partial', 1.5)])[0]}</div>
        <div class="barlegend" style="padding:0"><span>90d</span><span class="mono">api</span><span>now</span></div>
      </div>
    </div>
  </div>
  <aside>
    <div class="panel">
      <h2>subscribe to this</h2>
      <div class="pad stack">
        <p class="tiny dim" style="margin:0">Get the next update the moment it posts.</p>
        <input type="email" placeholder="you@example.com">
        <button>Notify me</button>
        <p class="tiny faint" style="margin:0">Confirmation required. One click to stop.</p>
      </div>
    </div>
    <div class="panel">
      <h2>machine readable</h2>
      <div class="pad">
        <div class="mono tiny dim">GET /api/v1/incidents/<br>&nbsp;&nbsp;inc_sfv023jzr08exgmy</div>
      </div>
    </div>
  </aside>
</div>"""
)

HISTORY_ROWS = [
    ("19 Aug", "Elevated API error rates", "major", "partial", "46m", "api, webhooks"),
    ("12 Aug", "Search results delayed", "minor", "warn", "2h 11m", "search"),
    ("05 Aug", "Storage migration", "maintenance", "maint", "4h 00m", "postgres"),
    ("28 Jul", "Webhook delivery backlog", "minor", "warn", "3h 42m", "webhooks"),
    ("14 Jul", "Authentication outage", "critical", "down", "1h 07m", "auth, api, web"),
]

files["mock-4.html"] = (
    headline("ok", "Incident history", "5 incidents in 90 days &middot; 99.94% availability", 99.94, "MTTR 2h 21m")
    + """
<div class="cols">
  <div>
    <div class="panel">
      <h2><span>incidents</span><span>last 90 days</span></h2>
      <table class="log">
        <thead><tr><th>date</th><th>incident</th><th>impact</th><th>duration</th><th>components</th></tr></thead>
        <tbody>"""
    + "".join(
        f'<tr><td>{d}</td><td class="k"><a href="mock-3.html" style="text-decoration:none">{html.escape(n)}</a></td>'
        f'<td><span class="tag" data-s="{s}">{i}</span></td><td>{dur}</td><td class="faint">{c}</td></tr>'
        for d, n, i, s, dur, c in HISTORY_ROWS
    )
    + """
        </tbody>
      </table>
    </div>
  </div>
  <aside>
    <div class="panel">
      <h2>by the numbers</h2>
      <div class="kpis">
        <div class="kpi"><b>5</b><span>incidents</span></div>
        <div class="kpi"><b>1</b><span>critical</span></div>
        <div class="kpi"><b>2h 21m</b><span>mean time to resolve</span></div>
        <div class="kpi"><b>14m</b><span>mean time to identify</span></div>
      </div>
    </div>
    <div class="panel">
      <h2>note</h2>
      <div class="pad tiny dim">
        Duration is measured from the first update to the resolving one, not from
        the first customer report. Where those differ, the gap is the interesting
        number and it belongs in the postmortem.
      </div>
    </div>
  </aside>
</div>"""
)

files["mock-5.html"] = (
    headline("ok", "Subscribe", "email, webhook, or poll the API", 99.981, "1,284 subscribers")
    + """
<div class="cols">
  <div>
    <div class="panel">
      <h2>email</h2>
      <div class="pad stack">
        <div><label for="e">address</label><input id="e" type="email" placeholder="you@example.com"></div>
        <div><label for="c">components (none = all)</label>
          <select id="c" multiple size="5">
            <option>api</option><option>web</option><option>auth</option>
            <option>postgres</option><option>workers</option><option>search</option>
            <option>cdn</option><option>webhooks</option>
          </select></div>
        <div><button>Subscribe</button></div>
        <p class="tiny faint" style="margin:0">Double opt-in. Nothing is sent until you confirm, and one
        click stops it for good.</p>
      </div>
    </div>
    <div class="panel">
      <h2>webhook</h2>
      <div class="pad stack">
        <div><label for="w">https endpoint</label><input id="w" type="text" placeholder="https://example.com/hooks/status"></div>
        <div><button>Register</button></div>
        <div class="mono tiny dim" style="border-left:2px solid var(--line); padding-left:11px">
          X-StatusPage-Timestamp: 1767225600<br>
          X-StatusPage-Signature: v1=&lt;hmac-sha256 of "ts.body"&gt;
        </div>
        <p class="tiny faint" style="margin:0">The timestamp is signed with the body, so a captured delivery
        cannot be replayed. Reject anything outside a few minutes of skew.</p>
      </div>
    </div>
  </div>
  <aside>
    <div class="panel">
      <h2>or just poll</h2>
      <div class="pad stack tiny mono dim">
        <div><a href="#">GET /api/v1/status</a></div>
        <div class="faint">{"indicator":"none"}</div>
        <div style="margin-top:6px"><a href="#">GET /api/v1/summary</a></div>
        <div class="faint">everything, one request, 15s cache</div>
      </div>
    </div>
  </aside>
</div>"""
)

files["mock-6.html"] = (
    headline("partial", "Operator console", "signed in as ada@meridian.example &middot; owner &middot; 2FA on", 99.94, "1 open")
    + """
<div class="cols">
  <div>
    <div class="panel">
      <h2><span>post an update</span><span data-s="down">inc_sfv023jzr08exgmy</span></h2>
      <div class="pad stack">
        <div class="row">
          <div style="flex:1"><label for="st">status</label>
            <select id="st"><option>investigating</option><option>identified</option>
            <option selected>monitoring</option><option>resolved</option></select></div>
          <div style="flex:1"><label for="im">impact</label>
            <select id="im"><option>minor</option><option selected>major</option><option>critical</option></select></div>
        </div>
        <div><label for="bd">update</label>
          <textarea id="bd" rows="4" placeholder="What changed since the last update?"></textarea></div>
        <div class="row">
          <label style="margin:0"><input type="checkbox" checked> notify 1,284 subscribers</label>
          <label style="margin:0"><input type="checkbox"> allow reopening</label>
        </div>
        <div class="row"><button>Post update</button><button class="ghost">Save draft</button></div>
      </div>
    </div>
    <div class="panel">
      <h2>components</h2>
      <table class="log">
        <tbody>
          <tr><td class="k">api</td><td><select><option selected>partial outage</option><option>operational</option></select></td></tr>
          <tr><td class="k">webhooks</td><td><select><option selected>degraded</option><option>operational</option></select></td></tr>
          <tr><td class="k">workers</td><td><select><option selected>degraded</option><option>operational</option></select></td></tr>
          <tr><td class="k">auth</td><td><select><option selected>operational</option></select></td></tr>
        </tbody>
      </table>
    </div>
  </div>
  <aside>
    <div class="panel">
      <h2>audit</h2>
      <div class="pad tiny mono stack">
        <div><span class="faint">15:24:06</span> incident.update <span data-s="ok">ok</span></div>
        <div><span class="faint">14:52:41</span> incident.update <span data-s="ok">ok</span></div>
        <div><span class="faint">14:41:02</span> authz.denied <span data-s="down">denied</span></div>
        <div><span class="faint">14:38:12</span> incident.create <span data-s="ok">ok</span></div>
        <div class="faint" style="margin-top:6px">chain verified &middot; 4,213 entries</div>
      </div>
    </div>
    <div class="panel">
      <h2>delivery queue</h2>
      <div class="kpis">
        <div class="kpi"><b>0</b><span>pending</span></div>
        <div class="kpi"><b>3</b><span>sent</span></div>
      </div>
    </div>
  </aside>
</div>"""
)

STATE = {"mock-1.html": "ok", "mock-2.html": "partial", "mock-3.html": "partial",
         "mock-4.html": "ok", "mock-5.html": "ok", "mock-6.html": "partial"}

for name, body in files.items():
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as fh:
        fh.write(shell(name, body, STATE[name]))

cards = "".join(
    f'<a class="card" href="{n}"><b>{html.escape(t)}</b><span class="faint mono tiny">{n}</span></a>'
    for n, t in PAGES
)
with open(os.path.join(OUT, "index.html"), "w", encoding="utf-8") as fh:
    fh.write(f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Console &middot; design direction</title>
<link rel="stylesheet" href="styles.css">
<style>
  .grid {{ display:grid; grid-template-columns:repeat(auto-fill, minmax(220px,1fr)); gap:12px; margin-top:22px; }}
  .card {{ display:flex; flex-direction:column; gap:6px; padding:15px; text-decoration:none;
          border:1px solid var(--line); border-radius:4px; background:var(--bg-raised);
          transition:border-color .12s, transform .12s; }}
  .card:hover {{ border-color:var(--ok); transform:translateY(-2px); }}
</style></head>
<body data-state="ok">
<main class="wrap">
  <section class="headline" data-state="ok">
    <span class="dot"></span>
    <div><h1>Console</h1><div class="sub">design direction &middot; dense, monospaced, dark-first</div></div>
  </section>
  <p class="dim" style="max-width:62ch; margin-top:22px">
    The status page as an operations instrument. Built for the reader who wants numbers &mdash; on-call
    engineers, platform teams, technical customers wiring this into their own dashboards. Latency traces,
    a live data-age ticker, keyboard navigation, and status expressed as a glyph as well as a colour.
  </p>
  <div class="grid">{cards}</div>
  <footer class="foot"><span>No web fonts, no images, no network.</span><span>Honours prefers-reduced-motion.</span></footer>
</main>
</body></html>
""")

print(f"wrote {len(files) + 1} files to {OUT}")
