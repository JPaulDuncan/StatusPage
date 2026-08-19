# Console — a design direction

The status page as an **operations instrument**.

Open `index.html`. Six screens, keyboard-navigable (`s` status, `h` history,
`b` subscribe, `c` console, `?` for the list).

## Who this is for

The reader who wants numbers, not comfort. On-call engineers deciding whether
to page someone. Platform teams correlating your incident with their own graphs.
Technical customers wiring `/api/v1/summary` into a wallboard. People who will
be looking at this next to Grafana at three in the morning, and would rather it
did not glow white at them.

## What it does differently

**Density over calm.** Eight components with latency traces, 90-day bars and
uptime figures fit above the fold. Nothing is hidden behind a disclosure.

**Numbers that a customer's own graphs can be checked against.** p50, p99, 5xx
rate, elapsed time, queue depth. If someone is asking "is it you or me?", the
fastest answer is a number they can compare with theirs.

**Blast radius, stated.** A panel that says which components are affected *and*
names the ones that are not. "Sign-in, CDN and the dashboard are unaffected" is
often the single most useful sentence during an outage.

**Identifiers everywhere.** `inc_sfv023jzr08exgmy` is in the header, because the
audience quotes it in tickets and Slack threads.

## The juice, and why each piece earns its place

Every animation here carries information. None of it is decoration.

| Effect | What it tells you |
| --- | --- |
| A heartbeat trace sweeping in the masthead | the page itself is live, not a cached copy from an hour ago |
| The status dot pulsing a halo | the current state, in your peripheral vision |
| A breathing left border on an open incident | this one is still happening, not history |
| The 90-day bars lifting under the cursor | which day you are hovering, without a tooltip you have to wait for |
| Uptime counting up on arrival | draws the eye to the number that matters, once, then stops. It counts from 97% of the figure rather than from zero: status pages get screenshotted into Slack and tickets constantly, and counting from zero produced capturable frames reading "36.277% uptime" |
| A ticking "checked 3s ago" | the age of the data is part of the data; a static timestamp cannot tell you whether you are looking at something fresh |

## Two things that got cut

**A staggered per-row reveal.** It looked lovely. It was also quietly wrong:
with `backwards` fill, each row sits at `opacity: 0` until its delay elapses, so
anything capturing the page before the animation finishes — a screenshot, a
print, a slow device, a crawler, a dropped frame — gets a component list that is
simply not there. On the one page somebody loads *because* something is broken,
content must never depend on an animation having run. The panel now fades once,
starting immediately, and every row inside it is readable from the first frame.

**Rendering the headline uptime as `0%` and letting JavaScript fill it in.**
The correct figure now lives in the markup and the script only animates towards
it. The other way round means a page claiming total unavailability whenever
JavaScript is blocked, slow or broken.

Both were caught by screenshotting the mocks rather than by looking at them in a
browser that had already finished loading.

## Accessibility

Status is conveyed three ways — a glyph (`●◐◑✕⚙`), a word, and a colour — so
nobody is relying on the one channel they cannot perceive. Roughly one man in
twelve has some colour-vision deficiency, and "is that amber or red?" is a
terrible question to be asking mid-incident.

Everything moving stops under `prefers-reduced-motion`.

## If you adopt this

The inline `<script>` here is fine for a standalone mock but would violate the
application's Content-Security-Policy, which allows no inline script at all. It
moves to a file, or gets the per-request nonce the middleware already generates.

No web fonts, no images, no network requests — the same constraint the real app
works under, because a status page has to render when the CDN it would have
loaded them from is part of the incident.
