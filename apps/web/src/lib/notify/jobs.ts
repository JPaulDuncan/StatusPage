import { recordAudit } from '@/lib/audit';
import { env } from '@/lib/env';
import { bearerToken } from '@/lib/http/authorization';
import { ApiError } from '@/lib/http/errors';
import { safeEqual } from '@/lib/security/keys';
import { pruneExpiredChallenges } from '@/lib/repo/mfa';
import { pruneRateLimitCounters } from '@/lib/security/ratelimit';
import { dispatchPending, pendingDeliveryCount } from './dispatch';

/**
 * The scheduled maintenance work, and the check that decides who may trigger it.
 *
 * Guarded by its own shared secret rather than by an API key or a scope: this is
 * infrastructure, not a user-facing capability, and no scope should ever imply
 * "you may drive the mailer". With JOB_TOKEN unset the endpoints are disabled
 * outright instead of open.
 */
export interface JobSummary {
  claimed: number;
  sent: number;
  failed: number;
  dropped: number;
  pruned_rate_limit_rows: number;
  pruned_mfa_challenges: number;
  still_pending: number;
}

export async function assertJobAuthorized(request: Request): Promise<void> {
  const expected = env().JOB_TOKEN;
  // 404, not 401: an unauthenticated caller learns nothing about whether this
  // deployment runs jobs over HTTP at all.
  if (!expected) throw ApiError.notFound('Job endpoint is not enabled.');

  const presented = request.headers.get('x-job-token') ?? bearerToken(request);
  if (!presented || !safeEqual(presented, expected)) {
    await recordAudit({ actorType: 'system', action: 'job.denied', outcome: 'denied' });
    throw ApiError.notFound('Job endpoint is not enabled.');
  }
}

export async function runScheduledJobs(): Promise<JobSummary> {
  const dispatch = await dispatchPending();
  const pruned = await pruneRateLimitCounters();
  const challenges = await pruneExpiredChallenges();
  const pending = await pendingDeliveryCount();

  const summary: JobSummary = {
    ...dispatch,
    pruned_rate_limit_rows: pruned,
    pruned_mfa_challenges: challenges,
    still_pending: pending,
  };
  await recordAudit({ actorType: 'system', action: 'job.dispatch', metadata: { ...summary } });
  return summary;
}
