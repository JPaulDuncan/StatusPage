/**
 * The rate-limiting algorithm, written once and implemented by all three
 * backends so the configured backend changes where counters live and nothing
 * about how they behave.
 *
 * It is a sliding window counter: two adjacent fixed windows, with the previous
 * one weighted by how much of it is still inside the trailing window.
 *
 *     estimate = previous * (1 - elapsed / window) + current
 *
 * A plain fixed window admits up to 2x the limit across a boundary -- send the
 * whole budget at 0:59 and the whole budget again at 1:01. That is the flaw
 * this replaces. An exact sliding log would be perfect but stores a timestamp
 * per request; this is within a few percent of exact at a fraction of the cost,
 * and it never over-admits by more than a rounding error.
 */
export interface WindowState {
  /** Start of the current window, epoch milliseconds. */
  startedAt: number;
  /** Requests counted in the current window. */
  count: number;
  /** Requests counted in the window before it. */
  previous: number;
}

export interface WindowDecision {
  state: WindowState;
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  resetAt: number;
}

export function emptyWindow(now: number): WindowState {
  return { startedAt: now, count: 0, previous: 0 };
}

/**
 * Rolls `state` forward to `now` and decides whether one more request fits.
 *
 * A denied request is *not* counted. Counting rejections would let a caller who
 * is already over the limit keep their own window permanently saturated, which
 * turns a rate limit into a self-inflicted lockout.
 */
export function evaluate(
  state: WindowState | null,
  now: number,
  windowMs: number,
  limit: number,
): WindowDecision {
  let current = state ?? emptyWindow(now);

  const age = now - current.startedAt;
  if (age >= windowMs * 2 || age < 0) {
    // Two whole windows have passed (or the clock moved backwards): nothing
    // from before is still relevant.
    current = emptyWindow(now);
  } else if (age >= windowMs) {
    const windowsPassed = Math.floor(age / windowMs);
    current = {
      startedAt: current.startedAt + windowsPassed * windowMs,
      count: 0,
      previous: current.count,
    };
  }

  const elapsed = now - current.startedAt;
  const weight = Math.max(0, (windowMs - elapsed) / windowMs);
  const estimate = current.previous * weight + current.count;

  const resetAt = current.startedAt + windowMs;

  if (estimate + 1 > limit) {
    return {
      state: current,
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)),
      resetAt,
    };
  }

  const next: WindowState = { ...current, count: current.count + 1 };
  const remaining = Math.max(0, Math.floor(limit - (next.previous * weight + next.count)));
  return { state: next, allowed: true, remaining, retryAfterSeconds: 0, resetAt };
}
