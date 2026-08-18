import { queryOne } from '@/db/client';
import { handler, json } from '@/lib/http/respond';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * Liveness/readiness probe.
 *
 * Deliberately terse: an unauthenticated health endpoint that reports version
 * numbers, migration state or connection strings is free reconnaissance. It
 * answers exactly one question -- can we reach the database -- and nothing more.
 */
export const GET = handler(async () => {
  try {
    await queryOne(`SELECT 1 AS ok`);
    return json({ status: 'ok' });
  } catch {
    return json({ status: 'degraded' }, { status: 503 });
  }
});
