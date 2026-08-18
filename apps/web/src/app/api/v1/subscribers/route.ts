import { z } from 'zod';
import { guard } from '@/lib/http/guard';
import { ApiError } from '@/lib/http/errors';
import { handler, json, parseQuery, readJson } from '@/lib/http/respond';
import { countSubscribers, listSubscribers, subscribeEmail, subscribeWebhook } from '@/lib/repo/subscribers';
import { getPage } from '@/lib/repo/page';
import { serializeSubscriber } from '@/lib/http/serialize';
import { paginationSchema, subscribeEmailSchema, subscribeWebhookSchema } from '@/lib/validation';
import { RATE_LIMITS } from '@/lib/security/ratelimit';
import { assertPublicHttpUrl } from '@/lib/security/ssrf';
import { hashIp } from '@/lib/security/keys';
import { sendMail } from '@/lib/notify/mailer';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = handler(async (request) => {
  await guard(request, { scope: 'subscribers:read', mutating: false });
  const q = parseQuery(request, paginationSchema);
  const page = await getPage();

  const [items, total] = await Promise.all([
    listSubscribers(page.id, q.per_page, (q.page - 1) * q.per_page),
    countSubscribers(page.id),
  ]);

  return json({
    subscribers: items.map(serializeSubscriber),
    pagination: { page: q.page, per_page: q.per_page, total },
  });
});

const createSchema = z.union([
  subscribeEmailSchema.extend({ kind: z.literal('email').default('email') }),
  subscribeWebhookSchema.extend({ kind: z.literal('webhook') }),
]);

/**
 * POST /api/v1/subscribers -- open to the public, which is the point of a
 * status page, and therefore the most abusable endpoint in the app.
 *
 * Three controls apply:
 *  - a tight per-IP rate limit (5/hour), because this endpoint sends mail;
 *  - double opt-in for email, so the endpoint cannot be used to bomb an address
 *    that never asked for anything;
 *  - the SSRF guard for webhooks, so it cannot be used to probe our own network.
 *
 * The response is intentionally uniform: it never reveals whether an address
 * was already subscribed.
 */
export const POST = handler(async (request) => {
  const ctx = await guard(request, { rateLimitRule: RATE_LIMITS.subscribe, allowAnonymous: true });
  const body = await readJson(request, createSchema);
  const page = await getPage();
  const ipHash = hashIp(ctx.ip);

  if (body.kind === 'webhook') {
    const check = await assertPublicHttpUrl(body.endpoint);
    if (!check.ok) {
      await ctx.audit({ action: 'subscriber.webhook.rejected', outcome: 'denied', metadata: { reason: check.reason ?? '' } });
      throw ApiError.validation([{ field: 'endpoint', message: check.reason ?? 'endpoint is not acceptable' }]);
    }

    const created = await subscribeWebhook({
      pageId: page.id,
      endpoint: body.endpoint,
      componentIds: body.component_ids,
      ipHash,
    });
    await ctx.audit({ action: 'subscriber.create', targetType: 'subscriber', targetId: created.id, metadata: { kind: 'webhook' } });

    return json(
      {
        subscriber: { id: created.id, kind: 'webhook' },
        // Shown exactly once. The receiver needs it to verify the HMAC on every
        // delivery; we keep only an encrypted copy for signing.
        signing_secret: created.signingSecret ?? null,
        signature_scheme: 'HMAC-SHA256 over "<X-StatusPage-Timestamp>.<raw body>", hex, prefixed "v1="',
      },
      { status: 201 },
    );
  }

  const created = await subscribeEmail({
    pageId: page.id,
    email: body.email,
    componentIds: body.component_ids,
    ipHash,
  });

  if (created.confirmationToken) {
    const base = env().APP_URL.replace(/\/$/, '');
    await sendMail({
      to: body.email,
      subject: `Confirm your subscription to ${page.name}`,
      text: [
        `Someone (probably you) asked to receive status updates for ${page.name}.`,
        '',
        `Confirm: ${base}/subscribe/confirm?token=${encodeURIComponent(created.confirmationToken)}`,
        '',
        'If this was not you, ignore this message -- no subscription is active until it is confirmed.',
      ].join('\n'),
    });
  }

  await ctx.audit({ action: 'subscriber.create', targetType: 'subscriber', targetId: created.id, metadata: { kind: 'email' } });

  // Same body whether the address is new, unconfirmed, or already subscribed.
  return json({ status: 'pending_confirmation' }, { status: 202 });
});
