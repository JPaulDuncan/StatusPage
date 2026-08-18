import { verifyApiKey } from '@/lib/auth/apikey';
import { resolveSessionToken, SESSION_COOKIE } from '@/lib/auth/session';
import { PUBLIC_SCOPES, ROLE_SCOPES, type Scope } from '@/lib/auth/scopes';
import { recordAudit, type AuditEntry } from '@/lib/audit';
import { env } from '@/lib/env';
import { clientIp, ipAllowed } from '@/lib/security/ip';
import { isSameOriginRequest, verifyCsrfToken } from '@/lib/security/csrf';
import { rateLimit, RATE_LIMITS, type RateLimitRule } from '@/lib/security/ratelimit';
import { ApiError } from './errors';

/**
 * One authorisation pipeline for the whole API.
 *
 * Routes never inspect headers or cookies themselves; they call `guard()` with
 * the scope they need and receive a resolved principal or an exception. Keeping
 * this in a single place is what makes "did we check auth on that endpoint?"
 * answerable by reading one file instead of forty.
 */

export type PrincipalType = 'user' | 'api_key' | 'anonymous';

export interface Principal {
  type: PrincipalType;
  id: string | null;
  label: string;
  scopes: Set<Scope>;
  sessionId?: string;
  csrfSecret?: string;
}

export const ANONYMOUS: Principal = {
  type: 'anonymous',
  id: null,
  label: 'anonymous',
  scopes: new Set<Scope>(PUBLIC_SCOPES),
};

export interface GuardContext {
  principal: Principal;
  ip: string | null;
  userAgent: string | null;
  audit: (entry: Omit<AuditEntry, 'actorType' | 'actorId' | 'actorLabel' | 'ip' | 'userAgent'>) => Promise<void>;
}

export interface GuardOptions {
  /** Scope required to proceed. Omit for endpoints that are genuinely public. */
  scope?: Scope;
  /** Defaults to true for unsafe methods. */
  mutating?: boolean;
  /** Overrides the automatically chosen rate-limit rule. */
  rateLimitRule?: RateLimitRule;
  /** Allow unauthenticated access (public read endpoints). */
  allowAnonymous?: boolean;
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export async function guard(request: Request, options: GuardOptions = {}): Promise<GuardContext> {
  const ip = clientIp(request);
  const userAgent = request.headers.get('user-agent');
  const mutating = options.mutating ?? UNSAFE_METHODS.has(request.method.toUpperCase());

  const principal = await authenticate(request);

  const context: GuardContext = {
    principal,
    ip,
    userAgent,
    audit: (entry) =>
      recordAudit({
        ...entry,
        actorType: principal.type,
        actorId: principal.id,
        actorLabel: principal.label,
        ip,
        userAgent,
      }),
  };

  // Rate limiting comes before authorisation so that a caller cannot use
  // permission-denied responses as a free oracle to probe object ids.
  const rule =
    options.rateLimitRule ??
    (principal.type === 'anonymous' ? RATE_LIMITS.publicRead : mutating ? RATE_LIMITS.apiWrite : RATE_LIMITS.apiRead);
  const identity = principal.id ?? ip;
  const limit = await rateLimit(rule, identity);
  if (!limit.allowed) {
    await context.audit({ action: 'rate_limit.exceeded', outcome: 'denied', metadata: { bucket: rule.bucket } });
    throw ApiError.rateLimited(limit.retryAfterSeconds);
  }

  if (mutating) {
    // Cookie-authenticated mutations are the only ones a browser can be tricked
    // into making, so they carry the CSRF requirements. Bearer-token callers
    // are exempt: the browser will not attach an Authorization header on their
    // behalf, which is precisely the property that makes tokens CSRF-immune.
    if (principal.type === 'user') {
      if (!isSameOriginRequest(request)) {
        await context.audit({ action: 'csrf.origin_rejected', outcome: 'denied' });
        throw ApiError.forbidden('Cross-origin request rejected.');
      }
      const token = request.headers.get('x-csrf-token');
      if (!principal.csrfSecret || !verifyCsrfToken(principal.csrfSecret, token)) {
        await context.audit({ action: 'csrf.token_rejected', outcome: 'denied' });
        throw ApiError.forbidden('Missing or invalid CSRF token.');
      }
    }

    if (!ipAllowed(ip, env().ADMIN_IP_ALLOWLIST)) {
      await context.audit({ action: 'ip_allowlist.rejected', outcome: 'denied' });
      throw ApiError.forbidden('Your network is not permitted to make changes.');
    }
  }

  if (options.scope) {
    if (principal.type === 'anonymous' && (!options.allowAnonymous || !principal.scopes.has(options.scope))) {
      // 401 rather than 403 for an anonymous caller: the correct next step is
      // "present a credential", which is what 401 means.
      throw ApiError.unauthorized();
    }
    if (!principal.scopes.has(options.scope)) {
      await context.audit({
        action: 'authz.denied',
        outcome: 'denied',
        metadata: { required: options.scope },
      });
      throw ApiError.forbidden(`This credential lacks the required scope: ${options.scope}.`);
    }
  }

  return context;
}

async function authenticate(request: Request): Promise<Principal> {
  const authorization = request.headers.get('authorization');
  if (authorization) {
    const match = /^Bearer\s+(\S+)$/i.exec(authorization.trim());
    // A malformed or unknown Authorization header is an explicit failure rather
    // than a silent downgrade to anonymous: falling through would let a caller
    // with a revoked key believe it still has read access.
    if (!match?.[1]) throw ApiError.unauthorized('Malformed Authorization header.');
    const key = await verifyApiKey(match[1]);
    if (!key) throw ApiError.unauthorized('The API key is invalid, expired or revoked.');
    return { type: 'api_key', id: key.id, label: key.name, scopes: new Set(key.scopes) };
  }

  const cookie = readCookie(request, SESSION_COOKIE);
  if (cookie) {
    const user = await resolveSessionToken(cookie);
    if (user) {
      return {
        type: 'user',
        id: user.id,
        label: user.email,
        scopes: new Set(ROLE_SCOPES[user.role]),
        sessionId: user.sessionId,
        csrfSecret: user.csrfSecret,
      };
    }
    // An expired cookie is not an error for public reads; fall through.
  }

  return ANONYMOUS;
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}
