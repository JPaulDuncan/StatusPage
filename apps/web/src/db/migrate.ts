import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { hashPassword } from '../lib/auth/password.js';

/**
 * Migration runner, and the container's first-run bootstrap.
 *
 * Plain `.sql` files applied in filename order, each inside its own
 * transaction, behind an advisory lock so two containers starting at once
 * cannot race. There is no down-migration: rolling a schema backwards in
 * production is a restore, not a script, and pretending otherwise mostly
 * produces untested reverse SQL that has never been run.
 *
 * This file deliberately depends on nothing but node built-ins, `pg` and the
 * password hasher, so it compiles to a standalone script for the container
 * image without dragging the application in behind it.
 */
const LOCK_ID = 4_242_424_242;

function sslConfig() {
  switch (process.env.DATABASE_SSL) {
    case 'require':
      return { rejectUnauthorized: true };
    case 'no-verify':
      return { rejectUnauthorized: false };
    default:
      return undefined;
  }
}

function migrationsDir(): string {
  // Overridable because the compiled script and the .sql files sit in different
  // places in the container image than they do in the source tree.
  if (process.env.MIGRATIONS_DIR) return process.env.MIGRATIONS_DIR;
  return join(dirname(fileURLToPath(import.meta.url)), 'migrations');
}

async function runMigrations(client: Client): Promise<number> {
  await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

  const dir = migrationsDir();
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();

  const { rows } = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.name));

  let count = 0;
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await readFile(join(dir, file), 'utf8');
    process.stdout.write(`applying ${file}\n`);
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      count += 1;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }
  return count;
}

/**
 * Creates the first owner account if -- and only if -- there are no users at
 * all. Never installs a fixed default password: an internet-reachable status
 * page with admin/admin is compromised within the hour. When ADMIN_PASSWORD is
 * unset a random one is generated and printed exactly once.
 */
async function bootstrapOwner(client: Client): Promise<void> {
  const email = process.env.ADMIN_EMAIL?.toLowerCase();
  if (!email) return;

  const { rows } = await client.query<{ count: string }>('SELECT COUNT(*)::text AS count FROM users');
  if (Number(rows[0]?.count ?? '0') > 0) return;

  const supplied = process.env.ADMIN_PASSWORD;
  const password = supplied ?? randomBytes(18).toString('base64url');
  if (supplied && supplied.length < 12) {
    throw new Error('ADMIN_PASSWORD must be at least 12 characters.');
  }

  const id = `usr_${randomBytes(10).toString('hex')}`;
  await client.query(`INSERT INTO users (id, email, name, password_hash, role) VALUES ($1, $2, $3, $4, 'owner')`, [
    id,
    email,
    'Owner',
    await hashPassword(password),
  ]);

  process.stdout.write(`created owner account: ${email}\n`);
  if (!supplied) process.stdout.write(`generated password (shown once): ${password}\n`);
}

async function main(): Promise<void> {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');

  const client = new Client({ connectionString, ssl: sslConfig() });
  await client.connect();

  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    const applied = await runMigrations(client);
    process.stdout.write(applied === 0 ? 'schema is up to date\n' : `applied ${applied} migration(s)\n`);
    await bootstrapOwner(client);
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    await client.end();
  }
}

main().catch((err: unknown) => {
  console.error('[migrate] failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
