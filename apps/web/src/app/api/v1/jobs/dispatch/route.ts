import { handler, json } from '@/lib/http/respond';
import { assertJobAuthorized, runScheduledJobs } from '@/lib/notify/jobs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * POST /api/v1/jobs/dispatch -- drains the notification queue and prunes
 * expired rate-limit rows.
 *
 * On a container deployment the compose `scheduler` service calls this on a
 * timer. Notifications are queued rather than sent inline precisely so that a
 * slow or hostile subscriber endpoint cannot stall an operator's incident write.
 */
export const POST = handler(async (request) => {
  await assertJobAuthorized(request);
  return json(await runScheduledJobs());
});
