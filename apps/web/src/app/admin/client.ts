'use client';

/**
 * Browser-side API helper for the admin console.
 *
 * Its one job beyond `fetch` is CSRF: every mutation needs an `X-CSRF-Token`
 * header carrying a token bound to the current session. The token lives in
 * memory only -- putting it in localStorage would hand it to any XSS that gets
 * a foothold, which is exactly the thing the token is meant to survive.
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

export class ApiClientError extends Error {
  readonly status: number;
  readonly fields?: Array<{ field: string; message: string }>;
  constructor(message: string, status: number, fields?: Array<{ field: string; message: string }>) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.fields = fields;
  }
}

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body) headers.set('Content-Type', 'application/json');
  if (method !== 'GET' && method !== 'HEAD') headers.set('X-CSRF-Token', await csrfToken());

  const response = await fetch(path, { ...init, headers, credentials: 'same-origin' });

  if (response.status === 204) return undefined as T;

  const payload = (await response.json().catch(() => ({}))) as {
    error?: { message?: string; fields?: Array<{ field: string; message: string }> };
  };

  if (!response.ok) {
    // A rejected token usually means the session rolled over; drop the cache so
    // the next attempt fetches a fresh one instead of failing forever.
    if (response.status === 401 || response.status === 403) cachedToken = null;
    throw new ApiClientError(payload.error?.message ?? `Request failed (${response.status})`, response.status, payload.error?.fields);
  }

  return payload as T;
}

export function clearCsrfCache(): void {
  cachedToken = null;
}
