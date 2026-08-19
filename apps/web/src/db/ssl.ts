import type { ConnectionOptions } from 'node:tls';

/**
 * Shared by the pooled application client and the standalone migration runner.
 *
 * It takes the raw value rather than reading configuration itself, because the
 * two callers get it from different places: the app from its validated `env()`,
 * the migration script straight from `process.env` (it compiles to a
 * dependency-free standalone script for the container image and so cannot
 * import the application's config layer).
 */
export function postgresSsl(mode: string | undefined): ConnectionOptions | undefined {
  switch (mode) {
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
