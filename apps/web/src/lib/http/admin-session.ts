import { currentUser, type SessionUser } from '@/lib/auth/session';
import { guard, type GuardContext } from './guard';
import { ApiError } from './errors';

/**
 * The gate on API key management, shared by the collection and item routes.
 *
 * An API key must never be able to mint or revoke another API key: that turns
 * any leaked key into a permanent foothold surviving revocation of the
 * original, and it defeats scope limits by letting a narrow key bootstrap a
 * wider one. So this requires a logged-in human, not merely an authenticated
 * principal.
 *
 * It lives here rather than in either route because two copies of an
 * authorisation check is one copy too many -- the one that gets updated and the
 * one that does not.
 */
export interface AdminSession {
  ctx: GuardContext;
  user: SessionUser;
}

export async function requireKeyAdmin(request: Request, action: string): Promise<AdminSession> {
  const ctx = await guard(request, { mutating: request.method !== 'GET' });

  // 401 when there is no credential at all, 403 when there is one but it is the
  // wrong kind: "authenticate" and "you may not do this" are different answers
  // and conflating them sends callers down the wrong path.
  if (ctx.principal.type === 'anonymous') throw ApiError.unauthorized();
  if (ctx.principal.type !== 'user') {
    throw ApiError.forbidden(`API keys can only be ${action} from an authenticated admin session.`);
  }

  const user = await currentUser();
  if (!user || (user.role !== 'owner' && user.role !== 'admin')) {
    await ctx.audit({ action: 'apikey.denied', outcome: 'denied', metadata: { attempted: action } });
    throw ApiError.forbidden('Only owners and admins can manage API keys.');
  }

  return { ctx, user };
}
