import { NextResponse, type NextRequest } from 'next/server';
import { contentSecurityPolicy, generateNonce, NONCE_HEADER, PATH_HEADER, securityHeaders } from '@/lib/security/headers';

/**
 * Runs before every matched request.
 *
 * Its whole job is to make the secure configuration the default rather than
 * something each route has to remember: a fresh CSP nonce per request, the
 * standard header set on every response, and a hard block on framing the admin
 * console. Adding a route cannot accidentally opt out of any of it.
 */
export function middleware(request: NextRequest): NextResponse {
  const nonce = generateNonce();

  // Forwarded to the render so the root layout can stamp the nonce onto the
  // scripts Next.js injects.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set(NONCE_HEADER, nonce);
  // Next.js looks for the policy on the *request* headers to decide which nonce
  // to stamp on the inline scripts it injects; setting it only on the response
  // leaves those scripts unnonced and the page blank under a strict CSP.
  requestHeaders.set('Content-Security-Policy', contentSecurityPolicy(nonce));
  // Server components cannot see the request path otherwise, and the admin gate
  // needs it to let an operator reach the enrolment screen while blocking the
  // rest of the console.
  requestHeaders.set(PATH_HEADER, request.nextUrl.pathname);

  const response = NextResponse.next({ request: { headers: requestHeaders } });

  for (const [key, value] of Object.entries(securityHeaders(nonce))) {
    response.headers.set(key, value);
  }

  // The admin console must never be cached by a shared proxy: one operator's
  // rendered incident list served to the next visitor is a real disclosure.
  if (request.nextUrl.pathname.startsWith('/admin')) {
    response.headers.set('Cache-Control', 'no-store, private');
  }

  return response;
}

export const config = {
  matcher: [
    // Everything except Next's own static output and the favicon.
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
