'use client';

import { ApiClientError } from './errors';

/**
 * The single browser-side entry point to the REST API, used by the admin
 * console and by the public subscribe form.
 *
 * Beyond `fetch` it does two things: attaches the CSRF token that
 * cookie-authenticated mutations require, and unwraps the API's error envelope
 * into an ApiClientError. Having one implementation matters mostly for the
 * second -- a second copy of the envelope parsing is a second place to forget
 * that field-level messages exist.
 *
 * The token lives in memory only. Putting it in localStorage would hand it to
 * any XSS that gets a foothold, which is exactly the thing it is meant to
 * survive.
 */
let cachedToken: string | null = null;

async function csrfToken(): Promise<string> {
  if (cachedToken) return cachedToken;
  const response = await fetch('/api/auth/session', { credentials: 'same-origin' });
  const payload = (await response.json()) as { csrf_token?: string };
  if (!payload.csrf_token) throw new ApiClientError('Your session has expired. Sign in again.', 401);
  cachedToken = payload.csrf_token;
  return cachedToken;
}

export interface ApiFetchOptions extends RequestInit {
  /**
   * Set for endpoints reached without a session -- the public subscribe form.
   * Those have no CSRF token to send, and asking for one would fail on an
   * endpoint that never needed it. The server enforces the token only for
   * cookie-authenticated principals, so this cannot be used to skip a check
   * that would otherwise apply.
   */
  anonymous?: boolean;
}

export async function apiFetch<T>(path: string, init: ApiFetchOptions = {}): Promise<T> {
  const { anonymous = false, ...requestInit } = init;
  const method = (requestInit.method ?? 'GET').toUpperCase();
  const mutating = method !== 'GET' && method !== 'HEAD';

  const headers = new Headers(requestInit.headers);
  headers.set('Accept', 'application/json');
  if (requestInit.body) headers.set('Content-Type', 'application/json');
  if (mutating && !anonymous) headers.set('X-CSRF-Token', await csrfToken());

  const response = await fetch(path, { ...requestInit, headers, credentials: 'same-origin' });
  if (response.status === 204) return undefined as T;

  const payload = (await response.json().catch(() => ({}))) as {
    error?: { message?: string; fields?: Array<{ field: string; message: string }> };
  };

  if (!response.ok) {
    // A rejected token usually means the session rolled over; drop the cache so
    // the next attempt fetches a fresh one instead of failing forever.
    if (response.status === 401 || response.status === 403) cachedToken = null;
    throw new ApiClientError(
      payload.error?.message ?? `Request failed (${response.status})`,
      response.status,
      payload.error?.fields,
    );
  }

  return payload as T;
}

export function clearCsrfCache(): void {
  cachedToken = null;
}

export { ApiClientError } from './errors';
