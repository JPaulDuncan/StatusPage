import { timingSafeEqual } from 'node:crypto';
import { recordAudit } from '@/lib/audit';
import { env } from '@/lib/env';
import { ApiError } from '@/lib/http/errors';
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
  still_pending: number;
}

export async function assertJobAuthorized(request: Request): Promise<void> {
  const expected = env().JOB_TOKEN;
  // 404, not 401: an unauthenticated caller learns nothing about whether this
  // deployment runs jobs over HTTP at all.
  if (!expected) throw ApiError.notFound('Job endpoint is not enabled.');

  const presented = request.headers.get('x-job-token') ?? bearer(request);
  if (!presented || !constantTimeEqual(presented, expected)) {
    await recordAudit({ actorType: 'system', action: 'job.denied', outcome: 'denied' });
    throw ApiError.notFound('Job endpoint is not enabled.');
  }
}

export async function runScheduledJobs(): Promise<JobSummary> {
  const dispatch = await dispatchPending();
  const pruned = await pruneRateLimitCounters();
  const pending = await pendingDeliveryCount();

  const summary: JobSummary = { ...dispatch, pruned_rate_limit_rows: pruned, still_pending: pending };
  await recordAudit({ actorType: 'system', action: 'job.dispatch', metadata: { ...summary } });
  return summary;
}

function bearer(request: Request): string | null {
  const header = request.headers.get('authorization');
  const match = header ? /^Bearer\s+(\S+)$/i.exec(header.trim()) : null;
  return match?.[1] ?? null;
}

function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
