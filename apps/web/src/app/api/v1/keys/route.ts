import { ApiError } from '@/lib/http/errors';
import { requireKeyAdmin } from '@/lib/http/admin-session';
import { handler, json, readJson } from '@/lib/http/respond';
import { issueApiKey, listApiKeys } from '@/lib/auth/apikey';
import { clampToRole, type Role } from '@/lib/auth/scopes';
import { createApiKeySchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = handler(async (request) => {
  const { ctx } = await requireKeyAdmin(request, 'listed');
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
  const { ctx, user } = await requireKeyAdmin(request, 'issued');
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
