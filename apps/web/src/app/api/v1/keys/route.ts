import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, readJson } from '@/lib/http/respond';
import { issueApiKey, listApiKeys } from '@/lib/auth/apikey';
import { clampToRole, type Role } from '@/lib/auth/scopes';
import { currentUser } from '@/lib/auth/session';
import { createApiKeySchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Key management is session-only.
 *
 * An API key must not be able to mint another API key: that turns any leaked
 * key into a permanent foothold that survives revoking the original, and it
 * defeats scope limits by letting a narrow key bootstrap a wider one. Minting
 * requires a logged-in human.
 */
async function requireSessionAdmin(request: Request) {
  const ctx = await guard(request, { mutating: request.method !== 'GET' });
  // 401 when there is no credential at all, 403 when there is one but it is the
  // wrong kind: "authenticate" and "you may not do this" are different answers
  // and conflating them sends callers down the wrong path.
  if (ctx.principal.type === 'anonymous') throw ApiError.unauthorized();
  if (ctx.principal.type !== 'user') {
    throw ApiError.forbidden('API keys can only be managed from an authenticated admin session.');
  }
  const user = await currentUser();
  if (!user || (user.role !== 'owner' && user.role !== 'admin')) {
    throw ApiError.forbidden('Only owners and admins can manage API keys.');
  }
  return { ctx, user };
}

export const GET = handler(async (request) => {
  const { ctx } = await requireSessionAdmin(request);
  const keys = await listApiKeys();
  await ctx.audit({ action: 'apikey.list' });

  return json({
    keys: keys.map((k) => ({
      id: k.id,
      name: k.name,
      description: k.description,
      // The prefix is public by design: it identifies a key in logs and in this
      // list without being usable on its own.
      prefix: k.prefix,
      scopes: k.scopes,
      last_used_at: k.last_used_at?.toISOString() ?? null,
      expires_at: k.expires_at?.toISOString() ?? null,
      revoked_at: k.revoked_at?.toISOString() ?? null,
      created_at: k.created_at.toISOString(),
    })),
  });
});

export const POST = handler(async (request) => {
  const { ctx, user } = await requireSessionAdmin(request);
  const body = await readJson(request, createApiKeySchema);

  const granted = clampToRole(body.scopes, user.role as Role);
  if (granted.length === 0) {
    throw ApiError.forbidden('None of the requested scopes are available to your role.');
  }

  const expiresAt = body.expires_in_days ? new Date(Date.now() + body.expires_in_days * 86_400_000) : null;
  const issued = await issueApiKey({
    name: body.name,
    description: body.description ?? null,
    scopes: granted,
    createdBy: user.id,
    expiresAt,
  });

  await ctx.audit({
    action: 'apikey.create',
    targetType: 'api_key',
    targetId: issued.id,
    metadata: {
      name: body.name,
      scopes: granted,
      dropped_scopes: body.scopes.filter((s) => !granted.includes(s)),
      expires_at: expiresAt?.toISOString() ?? null,
    },
  });

  return json(
    {
      key: { id: issued.id, prefix: issued.prefix, scopes: granted, expires_at: expiresAt?.toISOString() ?? null },
      // The only time the full token exists outside the client's hands.
      token: issued.token,
      warning: 'Store this token now. It is hashed on the server and cannot be shown again.',
    },
    { status: 201 },
  );
});
