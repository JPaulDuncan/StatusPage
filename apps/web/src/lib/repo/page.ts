import { query, queryOne } from '@/db/client';
import { newId } from '@/lib/ids';

export interface PageRecord {
  id: string;
  slug: string;
  name: string;
  headline: string | null;
  about: string | null;
  support_url: string | null;
  time_zone: string;
  branding_color: string;
}

/**
 * The deployment hosts exactly one page. The table keeps a `page_id` foreign key
 * on every row anyway, so multi-tenancy is a routing change rather than a
 * migration -- but nothing in the current code exposes a way to address a
 * second page, which keeps tenant-isolation bugs out of scope.
 */
const DEFAULT_SLUG = 'default';

export async function getPage(): Promise<PageRecord> {
  const existing = await queryOne<PageRecord>(
    `SELECT id, slug, name, headline, about, support_url, time_zone, branding_color
       FROM pages WHERE slug = $1`,
    [DEFAULT_SLUG],
  );
  if (existing) return existing;

  const created = await queryOne<PageRecord>(
    `INSERT INTO pages (id, slug, name, headline)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (slug) DO UPDATE SET updated_at = now()
     RETURNING id, slug, name, headline, about, support_url, time_zone, branding_color`,
    [newId('page'), DEFAULT_SLUG, 'Status', 'Current status of our services'],
  );
  if (!created) throw new Error('unable to initialise the status page record');
  return created;
}

export async function updatePage(
  id: string,
  patch: Partial<Pick<PageRecord, 'name' | 'headline' | 'about' | 'support_url' | 'time_zone' | 'branding_color'>>,
): Promise<void> {
  await query(
    `UPDATE pages SET
       name = COALESCE($2, name),
       headline = COALESCE($3, headline),
       about = COALESCE($4, about),
       support_url = COALESCE($5, support_url),
       time_zone = COALESCE($6, time_zone),
       branding_color = COALESCE($7, branding_color),
       updated_at = now()
     WHERE id = $1`,
    [
      id,
      patch.name ?? null,
      patch.headline ?? null,
      patch.about ?? null,
      patch.support_url ?? null,
      patch.time_zone ?? null,
      patch.branding_color ?? null,
    ],
  );
}
