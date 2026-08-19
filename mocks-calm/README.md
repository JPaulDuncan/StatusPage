# Calm — a design direction

The status page as **reassurance infrastructure**.

Open `index.html`. Six screens.

## Who this is for

Somebody who is already worried. Their thing is not working, and they want to
know within about two seconds whether it is them or us — and then, immediately,
what it means for them.

Customers. Support agents with a queue filling up. An executive who has been
forwarded a link. Journalists, occasionally. People who do not know what p99
means and should not have to.

Named after *calm technology*, which is precisely the job: inform without
demanding attention, and stay out of the way when there is nothing to say.

## What it does differently

**One enormous sentence.** "Everything is working." / "Some things are not
working." In a serif, at 44px, in plain English. Every other element on the page
is subordinate to it. You should be able to read this design from across a desk.

**"What this means for you."** The line the whole direction exists for. An
outage page that explains the *cause* but not the *consequence* leaves the
reader to work out whether they can carry on working, and they will usually
guess wrong:

> If you use the Meridian app in your browser, nothing is wrong — carry on. If
> you have built something on our API, roughly one request in twenty-five is
> currently failing; retrying works. Nothing has been lost.

**Plain names for components.** "Signing in", not `auth`. "Where your data
lives", not `postgres`. The reader does not have your architecture diagram and
does not want one.

**Updates written as a story.** "Looking into it" → "We know why" → "Nearly
there" → "Fixed". Ordinary words in place of `investigating` / `identified` /
`monitoring` / `resolved`, which are jargon borrowed from an internal process.

**One continuous 90-day band** instead of ninety separate bars. The shape of the
quarter is legible at a glance, a bad day still shows as a mark you can hover,
and it does not read as a chart demanding to be studied.

## The juice, and why each piece earns its place

**The beacon** is the centrepiece: a dot with three rings sweeping outward like
sonar. When everything is fine they drift slowly and calmly. During an incident
they tighten and quicken — the same information as the colour and the words,
carried by motion. Three independent channels, so nobody is relying on the one
they cannot perceive. It is also, frankly, the thing that makes the page feel
alive rather than like a cached error document.

**Relative time that updates itself.** "46 minutes ago" ages badly on a tab left
open since breakfast, and here the age of the news *is* news.

**Hovering the band** lifts a single day. Nothing else moves.

That is the entire list. Restraint is the design: a status page that bounces and
sparkles during an outage reads as either broken or unserious, and both cost you
the trust you built the page to protect.

## Things that are deliberately absent

- **No percentage in the headline.** "99.94%" invites arithmetic. "Everything is
  working" answers the question. The number is still there, per component, for
  anyone who wants it.
- **No severity taxonomy up front.** "Major" versus "critical" is an internal
  distinction. The reader wants to know if *their* thing works.
- **No per-row entrance animation.** Someone arriving mid-outage should not have
  to watch their answer assemble itself.

## Accessibility

Status reaches the reader as a shape, a word and a colour. The beacon's rings
are hidden entirely under `prefers-reduced-motion` — the core dot remains, so
the page still reads as live — and every other animation stops.

Body text is 16px on a warm off-white, with a serif reserved for the headline
where its higher contrast at large sizes is an advantage rather than a legibility
cost.

## If you adopt this

The one `<script>` here touches nothing load-bearing: every value it updates is
already correct in the markup. A status page that needs JavaScript to tell the
truth has picked the wrong dependency. It would still need to move to a file or
carry the CSP nonce the real application's middleware issues.

No web fonts, no images, no network requests.
