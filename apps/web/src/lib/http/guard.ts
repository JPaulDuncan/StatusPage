import { tokenPrefix, verifyApiKey } from '@/lib/auth/apikey';
import { resolveSessionToken, SESSION_COOKIE } from '@/lib/auth/session';
import { PUBLIC_SCOPES, ROLE_SCOPES, type Scope } from '@/lib/auth/scopes';
import { recordAudit, type AuditEntry } from '@/lib/audit';
import { env } from '@/lib/env';
import { clientIp, ipAllowed } from '@/lib/security/ip';
import { isSameOriginRequest, verifyCsrfToken } from '@/lib/security/csrf';
import { rateLimit, RATE_LIMITS, type RateLimitRule } from '@/lib/security/ratelimit';
import { bearerToken, hasAuthorizationHeader } from './authorization';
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
  /** Users only: whether the account holds an active second factor. */
  mfaEnrolled?: boolean;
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
  /**
   * Let a session through even when REQUIRE_MFA is set and the account has no
   * second factor yet. Set only on the handful of endpoints an operator needs
   * in order to enrol -- otherwise turning REQUIRE_MFA on would lock out
   * everyone who has not enrolled, including the person trying to.
   */
  allowUnenrolled?: boolean;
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

  // A deployment that requires a second factor requires it for everything an
  // operator does, not merely for signing in. Without this, enabling
  // REQUIRE_MFA after accounts already exist would leave every existing
  // password-only session fully privileged.
  if (
    env().REQUIRE_MFA &&
    principal.type === 'user' &&
    principal.mfaEnrolled === false &&
    !options.allowUnenrolled
  ) {
    await context.audit({ action: 'authz.mfa_required', outcome: 'denied' });
    throw new ApiError('forbidden', 'This deployment requires a second factor. Enrol one to continue.');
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
  if (hasAuthorizationHeader(request)) {
    // A malformed or unknown Authorization header is an explicit failure rather
    // than a silent downgrade to anonymous: falling through would let a caller
    // with a revoked key believe it still has read access.
    const token = bearerToken(request);
    if (!token) throw ApiError.unauthorized('Malformed Authorization header.');

    // Budget the guesses against one key, not against one client. 256 bits of
    // secret is not brute-forceable anyway; this bounds the noise and makes the
    // attempt visible in the audit log rather than lost in ordinary 401s.
    const prefix = tokenPrefix(token);
    if (prefix) {
      const attempts = await rateLimit(RATE_LIMITS.apiKeyFailure, `prefix:${prefix}`);
      if (!attempts.allowed) throw ApiError.rateLimited(attempts.retryAfterSeconds);
    }

    const key = await verifyApiKey(token);
    if (!key) {
      await recordAudit({
        actorType: 'anonymous',
        action: 'auth.api_key.rejected',
        outcome: 'denied',
        ip: clientIp(request),
        userAgent: request.headers.get('user-agent'),
        metadata: { prefix: prefix ?? 'malformed' },
      });
      throw ApiError.unauthorized('The API key is invalid, expired or revoked.');
    }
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
        mfaEnrolled: user.mfaEnrolled,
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
