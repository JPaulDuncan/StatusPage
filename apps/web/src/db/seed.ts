import { randomBytes } from 'node:crypto';
import { countUsers, createUser, findUserByEmail } from '@/lib/repo/users';
import { getPage } from '@/lib/repo/page';
import { createComponent, listComponents } from '@/lib/repo/components';
import { checkPasswordPolicy } from '@/lib/auth/password';
import { pool } from './client';

/**
 * First-run bootstrap: one owner account and a starter set of components.
 *
 * The owner password comes from ADMIN_PASSWORD when set; otherwise a random one
 * is generated and printed once. Seeding never installs a fixed default
 * password -- "admin/admin" reachable from the internet is how these things get
 * owned within the hour.
 *
 * Re-running is safe: it creates nothing that already exists.
 */
async function main(): Promise<void> {
  const email = (process.env.ADMIN_EMAIL ?? 'admin@example.com').toLowerCase();
  const page = await getPage();

  if ((await countUsers()) === 0) {
    const supplied = process.env.ADMIN_PASSWORD;
    const password = supplied ?? randomBytes(18).toString('base64url');

    if (supplied) {
      const policy = checkPasswordPolicy(supplied, [email]);
      if (!policy.ok) throw new Error(`ADMIN_PASSWORD rejected: it ${policy.problems.join('; it ')}`);
    }

    await createUser({ email, name: 'Owner', password, role: 'owner' });
    process.stdout.write(`created owner account: ${email}\n`);
    if (!supplied) {
      process.stdout.write(`generated password (shown once): ${password}\n`);
    }
  } else if (await findUserByEmail(email)) {
    process.stdout.write(`owner account already present: ${email}\n`);
  }

  if ((await listComponents(page.id)).length === 0) {
    const starters: Array<[string, string]> = [
      ['API', 'REST and GraphQL endpoints'],
      ['Web application', 'app.example.com'],
      ['Background jobs', 'Async processing and scheduled work'],
      ['Database', 'Primary datastore'],
    ];
    for (const [name, description] of starters) {
      await createComponent({
        pageId: page.id,
        name,
        description,
        status: 'operational',
        showcase: true,
        onlyShowIfDegraded: false,
        actor: 'seed',
      });
    }
    process.stdout.write(`created ${starters.length} starter components\n`);
  }
}

main()
  .then(() => pool().end())
  .catch(async (err: unknown) => {
    console.error('[seed] failed:', err instanceof Error ? err.message : err);
    await pool().end().catch(() => {});
    process.exit(1);
  });
