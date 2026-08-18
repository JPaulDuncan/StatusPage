import { z } from 'zod';
import { guard } from '@/lib/http/guard';
import { handler, json, parseQuery } from '@/lib/http/respond';
import { unsubscribeByToken } from '@/lib/repo/subscribers';
import { RATE_LIMITS } from '@/lib/security/ratelimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const tokenSchema = z.object({ token: z.string().min(20).max(200) });

/**
 * Unsubscribing must always work, first try, without a login. The token is the
 * only credential and it only ever removes a subscription -- the worst outcome
 * of a leaked unsubscribe link is that someone stops receiving email they can
 * re-request in ten seconds.
 */
export const GET = handler(async (request) => {
  await guard(request, { rateLimitRule: RATE_LIMITS.subscriptionManage, allowAnonymous: true, mutating: false });
  const { token } = parseQuery(request, tokenSchema);
  const removed = await unsubscribeByToken(token);
  return json({ unsubscribed: removed }, { status: removed ? 200 : 404 });
});
