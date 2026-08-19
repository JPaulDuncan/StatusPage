/**
 * Bearer-token extraction.
 *
 * One parser, because two would eventually disagree about whitespace or case
 * and the difference would be an authentication bypass in whichever one is
 * laxer. `Authorization` is case-insensitive per RFC 9110, hence the `i` flag.
 */
const BEARER = /^Bearer\s+(\S+)$/i;

export function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization');
  if (!header) return null;
  return BEARER.exec(header.trim())?.[1] ?? null;
}

/** True when the caller sent an Authorization header at all, valid or not. */
export function hasAuthorizationHeader(request: Request): boolean {
  return request.headers.get('authorization') !== null;
}
