import { z } from 'zod';
import { guard } from '@/lib/http/guard';
import { handler, json, parseQuery } from '@/lib/http/respond';
import { confirmSubscriber } from '@/lib/repo/subscribers';
import { RATE_LIMITS } from '@/lib/security/ratelimit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const tokenSchema = z.object({ token: z.string().min(20).max(200) });

/**
 * Confirmation is a GET because it is reached by clicking a link in an email.
 * That makes it non-idempotent-by-GET, which is a real (if minor) REST sin; the
 * alternative is an interstitial page that most recipients would abandon. The
 * token is single-use and unguessable, which is what actually matters.
 */
export const GET = handler(async (request) => {
  await guard(request, { rateLimitRule: RATE_LIMITS.subscriptionManage, allowAnonymous: true, mutating: false });
  const { token } = parseQuery(request, tokenSchema);
  const confirmed = await confirmSubscriber(token);
  return json({ confirmed }, { status: confirmed ? 200 : 404 });
});
