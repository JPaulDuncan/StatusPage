import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { env } from '@/lib/env';

/**
 * A single pooled Postgres connection per process.
 *
 * Every query in this codebase goes through `query`/`queryOne` with a
 * parameterised statement. There is no string interpolation of user input into
 * SQL anywhere in `src/` -- that is the whole of the injection defence, and it
 * is enforced by review rather than by a query builder.
 */

declare global {
  // eslint-disable-next-line no-var
  var __statuspagePool: Pool | undefined;
}

function sslConfig() {
  switch (env().DATABASE_SSL) {
    case 'require':
      return { rejectUnauthorized: true };
    case 'no-verify':
      // Accepts a self-signed server certificate. Present because managed
      // Postgres providers still ship them; it disables MITM protection, so it
      // is opt-in and never the default.
      return { rejectUnauthorized: false };
    default:
      return undefined;
  }
}

export function pool(): Pool {
  if (!globalThis.__statuspagePool) {
    const p = new Pool({
      connectionString: env().DATABASE_URL,
      max: env().DATABASE_POOL_MAX,
      ssl: sslConfig(),
      // A hung connection should surface as a 503, not as a request that never
      // returns and holds a serverless invocation open until the platform kills it.
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 10_000,
      application_name: 'statuspage',
    });
    p.on('error', (err) => {
      console.error('[db] idle client error', { message: err.message });
    });
    globalThis.__statuspagePool = p;
  }
  return globalThis.__statuspagePool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: readonly unknown[] = [],
): Promise<T[]> {
  const res = await pool().query<T>(text, params as unknown[]);
  return res.rows;
}

export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: readonly unknown[] = [],
): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

export async function transaction<T>(fn: (tx: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* connection is already gone; the server rolls back on disconnect */
    }
    throw err;
  } finally {
    client.release();
  }
}
