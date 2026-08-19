# Screen mocks

Static previews of every screen in the application. Open `index.html` and use
the strip at the top of each page to step through them.

They exist to make the UI reviewable without standing up Postgres and the app,
and to have something to point at in a design discussion.

## What they are, and are not

Each mock links the application's **real** `apps/web/src/app/globals.css`
rather than carrying a copy. A change to the product's styling shows up here
immediately; a mock cannot quietly drift into being a different design. The
tradeoff is that they only render correctly from inside this directory, which
is the right way round.

Nothing here is dynamic. There is no JavaScript, no network access, and the
forms do not submit. Where a screen would show real data, the content is
invented but plausible.

The uptime percentages are **computed from the bars** using the same weighting
as `lib/domain/uptime.ts` -- operational and degraded count as up, partial
outage as half, major outage as down, maintenance excluded. That is why a
component can show a yellow day and still read 100.00%: in this product, slow
is not down. Numbers typed in by hand would have hidden that.

## The scenario

All seventeen screens follow one story, so they can be read in order:

| | Screen |
| --- | --- |
| 1-3 | The public page: healthy, then mid-incident, then during planned maintenance |
| 4-5 | An incident's own page, and the history behind it |
| 6-7 | Subscribing, and the confirmation that follows |
| 8-9 | Signing in to the console, and what an operator sees on arrival |
| 10-12 | Managing components, opening an incident, posting updates to it |
| 13-15 | API keys, subscribers, and the audit trail of everything above |
| 16-17 | Two-factor enrolment and password change, and the second step of signing in |

A configuration change at 14:30 breaks a subset of API requests. The operator
opens an incident, identifies the cause, rolls back, and monitors. The console
screens show the same incident from the other side.

## Regenerating

`generate.py` is the source; the HTML is the artifact. Editing the HTML by hand
works for a one-off experiment but will be overwritten:

```bash
python3 mocks/generate.py
```

No dependencies beyond the standard library.
