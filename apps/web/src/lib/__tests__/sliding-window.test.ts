import { describe, expect, it } from 'vitest';
import { evaluate, type WindowState } from '@/lib/security/sliding-window';

const WINDOW = 60_000;
const LIMIT = 10;

/** Drives `n` requests through the limiter at a fixed instant. */
function burst(state: WindowState | null, now: number, n: number) {
  let current = state;
  let allowed = 0;
  for (let i = 0; i < n; i++) {
    const decision = evaluate(current, now, WINDOW, LIMIT);
    current = decision.state;
    if (decision.allowed) allowed += 1;
  }
  return { state: current, allowed };
}

describe('sliding window', () => {
  it('admits exactly the limit within one window', () => {
    const { allowed } = burst(null, 1_000_000, 15);
    expect(allowed).toBe(LIMIT);
  });

  it('does not count rejected requests against the caller', () => {
    // Otherwise a caller who is already over the limit keeps their own window
    // saturated and can never recover -- a self-inflicted lockout.
    const first = burst(null, 1_000_000, 50);
    expect(first.state?.count).toBe(LIMIT);
  });

  it('closes the boundary burst a fixed window would allow', () => {
    // The canonical fixed-window flaw: spend the budget at the end of one
    // window and the whole budget again at the start of the next, for 2x the
    // limit in a couple of seconds.
    const start = 1_000_000;
    const end = burst(null, start + WINDOW - 1_000, LIMIT); // full budget, late in the window
    const next = burst(end.state, start + WINDOW + 1_000, LIMIT); // immediately after the rollover

    expect(end.allowed).toBe(LIMIT);
    // Almost all of the previous window is still inside the trailing window, so
    // barely anything is available yet.
    expect(next.allowed).toBeLessThanOrEqual(1);
  });

  it('lets the budget back in gradually as the previous window ages out', () => {
    const start = 1_000_000;
    const spent = burst(null, start, LIMIT);

    const quarter = burst(spent.state, start + WINDOW * 1.25, LIMIT);
    const half = burst(quarter.state, start + WINDOW * 1.5, LIMIT);

    expect(quarter.allowed).toBeGreaterThan(0);
    expect(quarter.allowed).toBeLessThan(LIMIT);
    expect(half.allowed).toBeGreaterThan(0);
  });

  it('never admits more than the limit over any trailing window', () => {
    // Walk a request every second for ten minutes and assert the invariant at
    // every step: no 60-second span ever contains more than LIMIT successes.
    const start = 2_000_000;
    let state: WindowState | null = null;
    const accepted: number[] = [];

    for (let t = 0; t < 600; t++) {
      const now = start + t * 1000;
      for (let i = 0; i < 3; i++) {
        const decision = evaluate(state, now, WINDOW, LIMIT);
        state = decision.state;
        if (decision.allowed) accepted.push(now);
      }
    }

    for (const at of accepted) {
      const inWindow = accepted.filter((t) => t > at - WINDOW && t <= at).length;
      // The approximation can overshoot by a rounding error, never by a burst.
      expect(inWindow).toBeLessThanOrEqual(LIMIT + 1);
    }
    expect(accepted.length).toBeGreaterThan(50);
  });

  it('starts fresh after two idle windows', () => {
    const start = 1_000_000;
    const spent = burst(null, start, LIMIT);
    const later = burst(spent.state, start + WINDOW * 2.5, LIMIT);
    expect(later.allowed).toBe(LIMIT);
  });

  it('recovers from a clock that jumps backwards', () => {
    // NTP corrections happen. The window must not become permanently stuck.
    const spent = burst(null, 1_000_000, LIMIT);
    const backwards = evaluate(spent.state, 500_000, WINDOW, LIMIT);
    expect(backwards.allowed).toBe(true);
  });

  it('reports a retry-after that is never zero when denied', () => {
    const spent = burst(null, 1_000_000, LIMIT);
    const denied = evaluate(spent.state, 1_000_000, WINDOW, LIMIT);
    expect(denied.allowed).toBe(false);
    expect(denied.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });
});
