import { query, queryOne, transaction } from '@/db/client';
import { newId } from '@/lib/ids';
import type { ComponentStatus } from '@/lib/domain/status';
import { computeDailyUptime, utcMidnight, type DayUptime, type StatusEvent } from '@/lib/domain/uptime';

export interface ComponentRecord {
  id: string;
  page_id: string;
  group_id: string | null;
  name: string;
  description: string | null;
  status: ComponentStatus;
  position: number;
  showcase: boolean;
  only_show_if_degraded: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface ComponentGroupRecord {
  id: string;
  name: string;
  description: string | null;
  position: number;
  collapsed: boolean;
}

export async function listComponents(pageId: string): Promise<ComponentRecord[]> {
  return query<ComponentRecord>(
    `SELECT id, page_id, group_id, name, description, status, position, showcase,
            only_show_if_degraded, created_at, updated_at
       FROM components
      WHERE page_id = $1
      ORDER BY position ASC, created_at ASC`,
    [pageId],
  );
}

export async function listComponentGroups(pageId: string): Promise<ComponentGroupRecord[]> {
  return query<ComponentGroupRecord>(
    `SELECT id, name, description, position, collapsed
       FROM component_groups WHERE page_id = $1 ORDER BY position ASC, created_at ASC`,
    [pageId],
  );
}

export async function getComponent(pageId: string, id: string): Promise<ComponentRecord | null> {
  return queryOne<ComponentRecord>(
    `SELECT id, page_id, group_id, name, description, status, position, showcase,
            only_show_if_degraded, created_at, updated_at
       FROM components WHERE page_id = $1 AND id = $2`,
    [pageId, id],
  );
}

export interface CreateComponentInput {
  pageId: string;
  name: string;
  description?: string | null;
  status: ComponentStatus;
  groupId?: string | null;
  position?: number;
  showcase: boolean;
  onlyShowIfDegraded: boolean;
  actor: string;
}

export async function createComponent(input: CreateComponentInput): Promise<ComponentRecord> {
  return transaction(async (tx) => {
    const id = newId('cmp');
    const position =
      input.position ??
      (
        await tx.query<{ next: number }>(
          `SELECT COALESCE(MAX(position), -1) + 1 AS next FROM components WHERE page_id = $1`,
          [input.pageId],
        )
      ).rows[0]?.next ??
      0;

    const { rows } = await tx.query<ComponentRecord>(
      `INSERT INTO components (id, page_id, group_id, name, description, status, position, showcase, only_show_if_degraded)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, page_id, group_id, name, description, status, position, showcase,
                 only_show_if_degraded, created_at, updated_at`,
      [
        id,
        input.pageId,
        input.groupId ?? null,
        input.name,
        input.description ?? null,
        input.status,
        position,
        input.showcase,
        input.onlyShowIfDegraded,
      ],
    );

    // Seed the event stream so uptime has a defined starting point.
    await tx.query(`INSERT INTO component_events (id, component_id, status, actor) VALUES ($1, $2, $3, $4)`, [
      newId('evt'),
      id,
      input.status,
      input.actor,
    ]);

    const created = rows[0];
    if (!created) throw new Error('component insert returned no row');
    return created;
  });
}

export interface UpdateComponentInput {
  name?: string;
  description?: string | null;
  status?: ComponentStatus;
  groupId?: string | null;
  position?: number;
  showcase?: boolean;
  onlyShowIfDegraded?: boolean;
}

export async function updateComponent(
  pageId: string,
  id: string,
  patch: UpdateComponentInput,
  actor: string,
): Promise<ComponentRecord | null> {
  return transaction(async (tx) => {
    const current = (
      await tx.query<ComponentRecord>(`SELECT * FROM components WHERE page_id = $1 AND id = $2 FOR UPDATE`, [pageId, id])
    ).rows[0];
    if (!current) return null;

    const { rows } = await tx.query<ComponentRecord>(
      `UPDATE components SET
         name = COALESCE($3, name),
         description = CASE WHEN $4::boolean THEN $5 ELSE description END,
         status = COALESCE($6, status),
         group_id = CASE WHEN $7::boolean THEN $8 ELSE group_id END,
         position = COALESCE($9, position),
         showcase = COALESCE($10, showcase),
         only_show_if_degraded = COALESCE($11, only_show_if_degraded),
         updated_at = now()
       WHERE page_id = $1 AND id = $2
       RETURNING id, page_id, group_id, name, description, status, position, showcase,
                 only_show_if_degraded, created_at, updated_at`,
      [
        pageId,
        id,
        patch.name ?? null,
        patch.description !== undefined,
        patch.description ?? null,
        patch.status ?? null,
        patch.groupId !== undefined,
        patch.groupId ?? null,
        patch.position ?? null,
        patch.showcase ?? null,
        patch.onlyShowIfDegraded ?? null,
      ],
    );

    // Only a genuine change appends to the event stream. Writing an event on
    // every PATCH would make the uptime graph a record of API traffic rather
    // than of service health.
    if (patch.status && patch.status !== current.status) {
      await tx.query(`INSERT INTO component_events (id, component_id, status, actor) VALUES ($1, $2, $3, $4)`, [
        newId('evt'),
        id,
        patch.status,
        actor,
      ]);
    }

    return rows[0] ?? null;
  });
}

export async function setComponentStatuses(
  componentIds: readonly string[],
  status: ComponentStatus,
  actor: string,
  incidentId: string | null,
): Promise<void> {
  if (componentIds.length === 0) return;
  await transaction(async (tx) => {
    const { rows } = await tx.query<{ id: string; status: ComponentStatus }>(
      `SELECT id, status FROM components WHERE id = ANY($1::text[]) FOR UPDATE`,
      [componentIds],
    );
    const changed = rows.filter((r) => r.status !== status).map((r) => r.id);
    if (changed.length === 0) return;

    await tx.query(`UPDATE components SET status = $2, updated_at = now() WHERE id = ANY($1::text[])`, [changed, status]);
    for (const id of changed) {
      await tx.query(
        `INSERT INTO component_events (id, component_id, status, actor, incident_id) VALUES ($1, $2, $3, $4, $5)`,
        [newId('evt'), id, status, actor, incidentId],
      );
    }
  });
}

export async function deleteComponent(pageId: string, id: string): Promise<boolean> {
  const rows = await query(`DELETE FROM components WHERE page_id = $1 AND id = $2 RETURNING id`, [pageId, id]);
  return rows.length > 0;
}

export async function componentUptime(componentId: string, days: number): Promise<DayUptime[]> {
  const to = new Date();
  const from = new Date(utcMidnight(to).getTime() - (days - 1) * 86_400_000);

  const [events, prior] = await Promise.all([
    query<{ status: ComponentStatus; changed_at: Date }>(
      `SELECT status, changed_at FROM component_events
        WHERE component_id = $1 AND changed_at >= $2 ORDER BY changed_at ASC`,
      [componentId, from],
    ),
    queryOne<{ status: ComponentStatus }>(
      `SELECT status FROM component_events
        WHERE component_id = $1 AND changed_at < $2 ORDER BY changed_at DESC LIMIT 1`,
      [componentId, from],
    ),
  ]);

  const mapped: StatusEvent[] = events.map((e) => ({ status: e.status, changedAt: e.changed_at }));
  return computeDailyUptime(mapped, { from, to, initialStatus: prior?.status ?? 'operational' });
}

export async function createComponentGroup(input: {
  pageId: string;
  name: string;
  description?: string | null;
  position?: number;
  collapsed: boolean;
}): Promise<ComponentGroupRecord> {
  const row = await queryOne<ComponentGroupRecord>(
    `INSERT INTO component_groups (id, page_id, name, description, position, collapsed)
     VALUES ($1, $2, $3, $4, COALESCE($5, (SELECT COALESCE(MAX(position), -1) + 1 FROM component_groups WHERE page_id = $2)), $6)
     RETURNING id, name, description, position, collapsed`,
    [newId('grp'), input.pageId, input.name, input.description ?? null, input.position ?? null, input.collapsed],
  );
  if (!row) throw new Error('component group insert returned no row');
  return row;
}
