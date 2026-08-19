import { isProduction } from '@/lib/env';

/**
 * Response security headers, applied to every response from middleware.
 *
 * The CSP is nonce-based and carries no `unsafe-inline` at all -- not for
 * scripts, and (unusually) not for styles either. Next.js emits inline
 * bootstrap scripts, so the nonce is generated per request in middleware,
 * forwarded to the render via a request header, and read by the framework.
 * `strict-dynamic` lets Next's bootstrap load its own chunks without us
 * enumerating them.
 */
export const NONCE_HEADER = 'x-statuspage-nonce';
/** Request path, forwarded so server components can branch on it. */
export const PATH_HEADER = 'x-statuspage-path';

/** Web Crypto rather than node:crypto: this runs in middleware, which Next.js
 *  executes on the Edge runtime where node built-ins are unavailable. */
export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

export function contentSecurityPolicy(nonce: string): string {
  const directives: Array<[string, string[]]> = [
    ['default-src', ["'self'"]],
    ['base-uri', ["'self'"]],
    ['object-src', ["'none'"]],
    ['frame-ancestors', ["'none'"]],
    ['form-action', ["'self'"]],
    ['img-src', ["'self'", 'data:', 'https:']],
    ['font-src', ["'self'", 'data:']],
    // No 'unsafe-inline'. Every layout tweak lives in globals.css as a class,
    // so nothing in this application emits a style attribute or an inline
    // <style> block. A CSP that allows inline styles still leaks data through
    // crafted selectors given an injection point elsewhere, and -- worse --
    // reads as protection while providing very little.
    ['style-src', ["'self'"]],
    ['connect-src', ["'self'"]],
    [
      'script-src',
      isProduction()
        ? ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"]
        : // The dev server ships eval-based HMR; without this nothing renders locally.
          ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "'unsafe-eval'"],
    ],
  ];
  if (isProduction()) directives.push(['upgrade-insecure-requests', []]);
  return directives.map(([k, v]) => (v.length ? `${k} ${v.join(' ')}` : k)).join('; ');
}

export function securityHeaders(nonce: string): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Security-Policy': contentSecurityPolicy(nonce),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-site',
    // No feature in this app needs any of these; deny them all by default.
    'Permissions-Policy':
      'accelerometer=(), autoplay=(), camera=(), display-capture=(), encrypted-media=(), fullscreen=(self), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), usb=()',
  };
  if (isProduction()) {
    headers['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains; preload';
  }
  return headers;
}
