"""Generate the "Calm" alternative design.

The status page as reassurance infrastructure: one enormous plain-English
sentence, generous space, and a palette that reports bad news without shouting.
Aimed at the worried customer rather than the on-call engineer.
"""
import html
import os
import random

OUT = os.path.dirname(os.path.abspath(__file__))

PAGES = [
    ("mock-1.html", "Everything working"),
    ("mock-2.html", "Something is wrong"),
    ("mock-3.html", "What happened"),
    ("mock-4.html", "The past 90 days"),
    ("mock-5.html", "Get told"),
    ("mock-6.html", "Planned work"),
]
INDEX = {name: i for i, (name, _) in enumerate(PAGES)}

WORD = {"ok": "Working", "warn": "Slower than usual", "partial": "Partly down",
        "down": "Down", "maint": "Planned work"}
WEIGHT = {"ok": 1.0, "warn": 1.0, "partial": 0.5, "down": 0.0, "maint": None}


def band(seed, events=()):
    rng = random.Random(seed)
    days = [("ok", 24.0)] * 90
    for ago, state, hours in events:
        days[89 - ago] = (state, float(hours))
    for i, (state, _) in enumerate(days):
        if state == "ok" and rng.random() < 0.025:
            days[i] = ("warn", round(rng.uniform(0.5, 3), 1))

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
        when = "Today" if ago == 0 else f"{ago} days ago"
        note = "no problems" if state == "ok" else {
            "warn": "slower than usual", "partial": "partly down",
            "down": "down", "maint": "planned work"}[state]
        out.append(f'<i data-s="{state}" title="{when}: {note}"></i>')
    return "".join(out), (weighted / counted * 100 if counted else 0)


def service(name, desc, state, seed, events=()):
    bar, pct = band(seed, events)
    return f"""
<div data-s="{state}">
  <div class="svc">
    <div class="what"><b>{html.escape(name)}</b><span>{html.escape(desc)}</span></div>
    <div class="verdict-chip"><span class="pip"></span><span class="chip">{WORD[state]}</span></div>
  </div>
  <div class="band">{bar}</div>
  <div class="bandnote"><span>90 days ago</span><span>{pct:.2f}% of the time, working</span><span>Today</span></div>
</div>"""


def grouping(title):
    return f'<div class="grouping">{html.escape(title)}</div>'


SCRIPT = """<script>
  // The only script on the page, and nothing here is load-bearing: every value
  // it touches is already correct in the markup. A status page that needs
  // JavaScript to tell the truth has picked the wrong dependency.

  // Relative time, refreshed in place. "20 minutes ago" ages badly on a tab
  // left open since breakfast, and on this page the age of the news is part of
  // the news.
  const opened = Date.now() - 46 * 60 * 1000;
  const el = document.querySelector('[data-ago]');
  const phrase = (ms) => {
    const m = Math.floor(ms / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return m + (m === 1 ? ' minute ago' : ' minutes ago');
    const h = Math.floor(m / 60);
    return h + (h === 1 ? ' hour ago' : ' hours ago');
  };
  if (el) setInterval(() => { el.textContent = phrase(Date.now() - opened); }, 15000);
</script>"""


def shell(filename, body, mood="ok"):
    idx = INDEX[filename]
    title = PAGES[idx][1]
    prev = f'<a href="{PAGES[idx-1][0]}">Back</a>' if idx > 0 else '<span></span>'
    nxt = f'<a href="{PAGES[idx+1][0]}">Next</a>' if idx < len(PAGES) - 1 else '<span></span>'

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Meridian &middot; {html.escape(title)}</title>
<link rel="stylesheet" href="styles.css">
<style>
  .review {{
    display:flex; gap:14px; align-items:center; flex-wrap:wrap;
    padding:9px 24px; font-size:13px; background:var(--card);
    border-bottom:1px solid var(--rule); color:var(--ink-soft);
  }}
  .review a {{ color:var(--maint); text-decoration:none; }}
  .review .sp {{ flex:1; }}
  .review b {{ color:var(--ink); letter-spacing:0.07em; text-transform:uppercase; font-size:11.5px; }}
</style>
</head>
<body data-mood="{mood}">
<div class="review">
  <b>Calm</b><span>{html.escape(title)}</span>
  <span class="sp"></span>
  <span>{idx + 1} of {len(PAGES)}</span>{prev}<a href="index.html">Index</a>{nxt}
</div>

<div class="page">
  <header class="masthead">
    <a class="mark" href="mock-1.html">Meridian</a>
    <nav>
      <a href="mock-4.html">History</a>
      <a href="mock-6.html">Planned work</a>
      <a href="mock-5.html">Get told</a>
    </nav>
  </header>
{body}
  <footer class="close">
    <p>Updated automatically. <a href="#">Machine-readable version</a> for anyone building on top of this.</p>
  </footer>
</div>
{SCRIPT}
</body>
</html>
"""


def verdict(mood, headline, since):
    return f"""
  <section class="verdict arrive">
    <div class="beacon" aria-hidden="true">
      <span class="ring"></span><span class="ring"></span><span class="ring"></span>
      <span class="core"></span>
    </div>
    <h1>{headline}</h1>
    <p class="since">{since}</p>
  </section>"""


HEALTHY = (
    grouping("Using Meridian")
    + service("The app", "Where you do your work", "ok", 2)
    + service("Signing in", "Logging in and staying logged in", "ok", 3)
    + service("Search", "Finding things", "ok", 6, [(22, "warn", 6)])
    + grouping("Connecting to Meridian")
    + service("The API", "For anything you have built on us", "ok", 1, [(41, "warn", 3)])
    + service("Webhooks", "Events we send to you", "ok", 8, [(11, "warn", 2)])
    + grouping("Behind the scenes")
    + service("Background work", "Exports, imports and scheduled jobs", "ok", 5)
    + service("Storage", "Where your data lives", "ok", 4, [(36, "partial", 2.5)])
)

DEGRADED = (
    grouping("Using Meridian")
    + service("The app", "Where you do your work", "ok", 2)
    + service("Signing in", "Logging in and staying logged in", "ok", 3)
    + service("Search", "Finding things", "ok", 6, [(22, "warn", 6)])
    + grouping("Connecting to Meridian")
    + service("The API", "For anything you have built on us", "partial", 1, [(0, "partial", 1.5), (41, "warn", 3)])
    + service("Webhooks", "Events we send to you", "warn", 8, [(0, "warn", 1.5), (11, "warn", 2)])
    + grouping("Behind the scenes")
    + service("Background work", "Exports, imports and scheduled jobs", "warn", 5, [(0, "warn", 1.2)])
    + service("Storage", "Where your data lives", "ok", 4, [(36, "partial", 2.5)])
)

STORY = """
<ul class="story">
  <li class="now">
    <span class="step">Nearly there</span><span class="stamp">15:24 UTC</span>
    <p>We have undone the change and errors have stopped. We are watching for half an hour before we call
       this finished, in case it comes back.</p>
  </li>
  <li>
    <span class="step">We know why</span><span class="stamp">14:52 UTC</span>
    <p>A change we released at 14:30 is turning away some API requests. We are undoing it now. Anything
       your webhooks missed will be delivered once this clears &mdash; you do not need to do anything.</p>
  </li>
  <li>
    <span class="step">Looking into it</span><span class="stamp">14:38 UTC</span>
    <p>Some API requests are failing. Signing in and the app itself are working normally. Our on-call
       engineer is on it.</p>
  </li>
</ul>"""

MEANS = """
<div class="means">
  <b>What this means for you</b>
  <p>If you use the Meridian app in your browser, nothing is wrong &mdash; carry on. If you have built
     something on our API, roughly one request in twenty-five is currently failing; retrying works.
     Nothing has been lost.</p>
</div>"""

files = {}

files["mock-1.html"] = (
    verdict("ok", "Everything is working", 'No problems for 7 days. Last checked <span data-ago>just now</span>.')
    + f"""
  <div class="note arrive">
    <header><span>What we run</span><span>90-day record</span></header>
    {HEALTHY}
  </div>

  <div class="note">
    <header>Coming up</header>
    <div class="inner">
      <p style="margin:0 0 6px"><b>Search maintenance</b> &mdash; Tuesday 26 August, 2:00&ndash;3:00 UTC</p>
      <p class="quiet small" style="margin:0">Search results may be incomplete for up to 40 minutes.
      Everything else keeps working. <a href="mock-6.html">More detail</a>.</p>
    </div>
  </div>

  <div class="note">
    <header>Stay in the loop</header>
    <div class="inner row">
      <p class="quiet small" style="margin:0; flex:1; min-width:220px">
        We will email you when something breaks, and again when it is fixed. Nothing else, ever.</p>
      <a href="mock-5.html"><button>Get told</button></a>
    </div>
  </div>"""
)

files["mock-2.html"] = (
    verdict("partial", "Some things are not working",
            'Started <span data-ago>46 minutes ago</span>. We are on it.')
    + f"""
  <div class="note alarm arrive">
    <header><span>Happening now</span><span>Updated 15:24 UTC</span></header>
    <div class="inner">
      {MEANS}
      <h2 style="font-family:var(--serif); font-size:22px; margin:0 0 4px">Some API requests are failing</h2>
      <p class="quiet small" style="margin:0 0 20px">Affects the API and webhooks. Next update by 15:55 UTC.</p>
      {STORY}
    </div>
  </div>

  <div class="note">
    <header><span>What we run</span><span>90-day record</span></header>
    {DEGRADED}
  </div>"""
)

files["mock-3.html"] = (
    verdict("ok", "This was fixed", "Lasted 1 hour and 4 minutes on 19 August.")
    + f"""
  <div class="note arrive">
    <header><span>Some API requests were failing</span><span>Resolved</span></header>
    <div class="inner">
      <div class="means" style="background:var(--ok-wash); border-left-color:var(--ok)">
        <b style="color:var(--ok)">Where it left things</b>
        <p>Nothing was lost. Webhook events queued during the hour have all been delivered. If your own
           systems logged errors between 14:38 and 15:42 UTC, this was why.</p>
      </div>
      <ul class="story">
        <li>
          <span class="step">Fixed</span><span class="stamp">15:42 UTC</span>
          <p>Error rates have been normal for thirty minutes. We are calling this done. A fuller write-up
             follows within five working days.</p>
        </li>
      </ul>
      {STORY}
    </div>
  </div>

  <div class="note">
    <header>Why it happened</header>
    <div class="inner">
      <p style="margin:0 0 12px">A configuration change released at 14:30 UTC rejected API requests carrying
      a particular kind of authentication token. Our tests did not cover that combination.</p>
      <p class="quiet small" style="margin:0">We have added a check for it, and we are changing how this kind
      of configuration is released so a bad one reaches a fraction of traffic before all of it.</p>
    </div>
  </div>"""
)


PAST = [
    ("19 Aug", "Some API requests were failing", "1 hour 4 minutes", "down",
     "A configuration change turned away requests with a particular kind of token."),
    ("12 Aug", "Search was slow", "2 hours 11 minutes", "warn",
     "Rebuilding the search index took longer than planned. Nothing was lost."),
    ("5 Aug", "Planned storage move", "4 hours", "maint",
     "Announced a week ahead. Finished early, with no interruption."),
    ("28 Jul", "Webhooks arrived late", "3 hours 42 minutes", "warn",
     "A backlog built up behind a slow customer endpoint. Everything queued was delivered."),
    ("14 Jul", "Nobody could sign in", "1 hour 7 minutes", "down",
     "An expired certificate we were not watching. We watch it now, thirty days ahead."),
]

files["mock-4.html"] = (
    verdict("ok", "Five interruptions in 90 days", "Working 99.94% of the time.")
    + """
  <div class="note arrive">
    <header><span>Everything that went wrong</span><span>Newest first</span></header>
    <table class="past">"""
    + "".join(
        f'<tr data-s="{s}"><td class="when">{d}</td><td>'
        f'<div class="row" style="gap:10px; margin-bottom:3px"><span class="pip"></span>'
        f'<a href="mock-3.html" style="font-weight:500">{html.escape(n)}</a>'
        f'<span class="chip" style="margin-left:auto">{dur}</span></div>'
        f'<span class="quiet small">{html.escape(why)}</span></td></tr>'
        for d, n, dur, s, why in PAST
    )
    + """
    </table>
  </div>

  <div class="note">
    <header>How we count</header>
    <div class="inner quiet small">
      <p style="margin:0 0 10px">Time is measured from our first public update to the one that says it is
      fixed &mdash; not from when we noticed internally. Where those differ, the gap is the interesting
      number, and it belongs in the write-up rather than hidden in an average.</p>
      <p style="margin:0">Planned work is listed here too, but it does not count against the percentage.
      Work announced a week in advance is not an outage.</p>
    </div>
  </div>"""
)

files["mock-5.html"] = (
    verdict("ok", "We will tell you", "One email when something breaks, one when it is fixed.")
    + """
  <div class="note arrive">
    <header>By email</header>
    <div class="inner stack">
      <div>
        <label for="em">Your email address</label>
        <input id="em" type="email" placeholder="you@example.com">
      </div>
      <div>
        <label for="pick">Only tell me about (leave empty for everything)</label>
        <select id="pick" multiple size="5">
          <option>The app</option><option>Signing in</option><option>Search</option>
          <option>The API</option><option>Webhooks</option>
          <option>Background work</option><option>Storage</option>
        </select>
      </div>
      <div class="row"><button>Subscribe</button>
        <span class="quiet tiny">We will send one message to check it is really you.</span></div>
    </div>
  </div>

  <div class="note">
    <header>Or to your own systems</header>
    <div class="inner stack">
      <div>
        <label for="hook">A URL we can post to</label>
        <input id="hook" type="text" placeholder="https://example.com/hooks/status">
      </div>
      <div class="row"><button class="plain">Add webhook</button>
        <span class="quiet tiny">Signed, so you can check it really came from us.</span></div>
    </div>
  </div>

  <div class="note">
    <header>What we promise</header>
    <div class="inner quiet small">
      <p style="margin:0 0 9px">Only status. No product news, no offers, no newsletter.</p>
      <p style="margin:0 0 9px">One click to stop, from any message, with no sign-in and no questions.</p>
      <p style="margin:0">We will not share your address, and it is masked everywhere in our own admin tools.</p>
    </div>
  </div>"""
)

files["mock-6.html"] = (
    verdict("maint", "One piece of planned work", "Nothing is wrong right now.")
    + """
  <div class="note arrive">
    <header><span>Tuesday 26 August</span><span>2:00&ndash;3:00 UTC</span></header>
    <div class="inner">
      <div class="means" style="background:var(--maint-wash); border-left-color:var(--maint)">
        <b style="color:var(--maint)">What you will notice</b>
        <p>Search may miss recent items for up to 40 minutes. Everything else &mdash; the app, signing in,
           the API &mdash; carries on as normal. There is nothing you need to do.</p>
      </div>
      <h2 style="font-family:var(--serif); font-size:22px; margin:0 0 6px">Rebuilding the search index</h2>
      <p class="quiet" style="margin:0 0 16px">We are moving search onto newer hardware. We picked the
      quietest hour of the week for it, and we will post here when it starts and when it finishes.</p>
      <p class="quiet small" style="margin:0">In your timezone this is
      <b>Tuesday 26 August, 3:00&ndash;4:00 BST</b>.</p>
    </div>
  </div>

  <div class="note">
    <header>Finished work</header>
    <div class="inner">
      <div class="emptiness" style="padding:26px 0">
        <b>Nothing else planned</b>
        We announce planned work at least a week ahead, here and by email.
      </div>
    </div>
  </div>"""
)

MOOD = {"mock-1.html": "ok", "mock-2.html": "partial", "mock-3.html": "ok",
        "mock-4.html": "ok", "mock-5.html": "ok", "mock-6.html": "maint"}

for name, body in files.items():
    with open(os.path.join(OUT, name), "w", encoding="utf-8") as fh:
        fh.write(shell(name, body, MOOD[name]))

cards = "".join(
    f'<a class="tile" href="{n}"><b>{html.escape(t)}</b><span class="quiet tiny">{n}</span></a>'
    for n, t in PAGES
)
with open(os.path.join(OUT, "index.html"), "w", encoding="utf-8") as fh:
    fh.write(f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Calm &middot; design direction</title>
<link rel="stylesheet" href="styles.css">
<style>
  .tiles {{ display:grid; grid-template-columns:repeat(auto-fill, minmax(210px,1fr)); gap:14px; margin-top:26px; }}
  .tile {{ display:flex; flex-direction:column; gap:5px; padding:19px; text-decoration:none;
          background:var(--card); border:1px solid var(--rule); border-radius:13px;
          box-shadow:var(--lift); transition:transform .14s ease; }}
  .tile:hover {{ transform:translateY(-3px); }}
  .tile b {{ font-family:var(--serif); font-size:17px; }}
</style></head>
<body data-mood="ok">
<div class="page">
  <section class="verdict">
    <div class="beacon" aria-hidden="true">
      <span class="ring"></span><span class="ring"></span><span class="ring"></span><span class="core"></span>
    </div>
    <h1>Calm</h1>
    <p class="since">A design direction</p>
  </section>
  <p class="quiet" style="max-width:58ch; margin:0 auto; text-align:center">
    The status page as reassurance infrastructure. The person loading it is usually worried, so the page
    answers in one enormous plain-English sentence, then explains what it means for them specifically.
    Written for customers and support teams rather than for engineers.
  </p>
  <div class="tiles">{cards}</div>
  <footer class="close">No web fonts, no images, no network. Honours prefers-reduced-motion.</footer>
</div>
</body></html>
""")

print(f"wrote {len(files) + 1} files to {OUT}")
