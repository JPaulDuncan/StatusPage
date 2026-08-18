import { handler, json } from '@/lib/http/respond';
import { assertJobAuthorized, runScheduledJobs } from '@/lib/notify/jobs';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * GET /api/v1/jobs/cron -- the same work as POST /api/v1/jobs/dispatch.
 *
 * It exists only because Vercel Cron issues a GET and sends its secret as
 * `Authorization: Bearer <CRON_SECRET>`; set CRON_SECRET to the same value as
 * JOB_TOKEN. A serverless deployment has no long-lived process to run a timer
 * in, so the platform scheduler is what moves the notification queue.
 *
 * A GET that has side effects is a REST sin. It is contained: the endpoint is
 * unlisted, requires the shared secret, and the work it performs is idempotent
 * -- draining an empty queue does nothing.
 */
export const GET = handler(async (request) => {
  await assertJobAuthorized(request);
  return json(await runScheduledJobs());
});
