import { query, queryOne, transaction } from '@/db/client';
import { newId, newShortlink } from '@/lib/ids';
import type { ComponentStatus, Impact } from '@/lib/domain/status';
import { isTerminalStatus } from '@/lib/domain/status';
import type { AnyStatus } from '@/lib/domain/incidents';
import { setComponentStatuses } from './components';

export interface IncidentRecord {
  id: string;
  page_id: string;
  kind: 'incident' | 'maintenance';
  name: string;
  status: AnyStatus;
  impact: Impact;
  shortlink: string | null;
  visible: boolean;
  scheduled_for: Date | null;
  scheduled_until: Date | null;
  auto_transition: boolean;
  started_at: Date;
  resolved_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface IncidentUpdateRecord {
  id: string;
  incident_id: string;
  status: AnyStatus;
  body: string;
  display_at: Date;
  author: string | null;
  created_at: Date;
}

export interface IncidentWithDetail extends IncidentRecord {
  updates: IncidentUpdateRecord[];
  component_ids: string[];
}

export interface ListIncidentsFilter {
  pageId: string;
  kind?: 'incident' | 'maintenance';
  unresolved?: boolean;
  status?: string;
  page: number;
  perPage: number;
  /** Hidden incidents are only visible to authenticated readers. */
  includeHidden?: boolean;
}

export async function listIncidents(filter: ListIncidentsFilter): Promise<{ items: IncidentWithDetail[]; total: number }> {
  const conditions = ['i.page_id = $1'];
  const params: unknown[] = [filter.pageId];

  if (!filter.includeHidden) conditions.push('i.visible = TRUE');
  if (filter.kind) {
    params.push(filter.kind);
    conditions.push(`i.kind = $${params.length}`);
  }
  if (filter.status) {
    params.push(filter.status);
    conditions.push(`i.status = $${params.length}`);
  }
  if (filter.unresolved) {
    conditions.push(`i.status NOT IN ('resolved', 'completed', 'postmortem')`);
  }

  const where = conditions.join(' AND ');
  const offset = (filter.page - 1) * filter.perPage;

  const [rows, countRow] = await Promise.all([
    query<IncidentRecord>(
      `SELECT i.* FROM incidents i WHERE ${where}
        ORDER BY COALESCE(i.scheduled_for, i.started_at) DESC, i.created_at DESC
        LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, filter.perPage, offset],
    ),
    queryOne<{ count: string }>(`SELECT COUNT(*)::text AS count FROM incidents i WHERE ${where}`, params),
  ]);

  const items = await hydrate(rows);
  return { items, total: Number(countRow?.count ?? 0) };
}

export async function getIncident(pageId: string, id: string, includeHidden = false): Promise<IncidentWithDetail | null> {
  const row = await queryOne<IncidentRecord>(
    `SELECT * FROM incidents WHERE page_id = $1 AND (id = $2 OR shortlink = $2) ${includeHidden ? '' : 'AND visible = TRUE'}`,
    [pageId, id],
  );
  if (!row) return null;
  return (await hydrate([row]))[0] ?? null;
}

/**
 * Two follow-up queries for the whole page of incidents rather than two per
 * incident. The N+1 version is invisible with ten incidents and painful with a
 * thousand, and the public page is the one endpoint that gets hammered during
 * exactly the outage where the database is already unhappy.
 */
async function hydrate(rows: IncidentRecord[]): Promise<IncidentWithDetail[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const [updates, links] = await Promise.all([
    query<IncidentUpdateRecord>(
      `SELECT id, incident_id, status, body, display_at, author, created_at
         FROM incident_updates WHERE incident_id = ANY($1::text[])
        ORDER BY display_at DESC, created_at DESC`,
      [ids],
    ),
    query<{ incident_id: string; component_id: string }>(
      `SELECT incident_id, component_id FROM incident_components WHERE incident_id = ANY($1::text[])`,
      [ids],
    ),
  ]);

  const updatesBy = new Map<string, IncidentUpdateRecord[]>();
  for (const u of updates) {
    const list = updatesBy.get(u.incident_id) ?? [];
    list.push(u);
    updatesBy.set(u.incident_id, list);
  }
  const componentsBy = new Map<string, string[]>();
  for (const l of links) {
    const list = componentsBy.get(l.incident_id) ?? [];
    list.push(l.component_id);
    componentsBy.set(l.incident_id, list);
  }

  return rows.map((r) => ({
    ...r,
    updates: updatesBy.get(r.id) ?? [],
    component_ids: componentsBy.get(r.id) ?? [],
  }));
}

export interface CreateIncidentInput {
  pageId: string;
  kind: 'incident' | 'maintenance';
  name: string;
  status: AnyStatus;
  impact: Impact;
  body: string;
  componentIds: readonly string[];
  componentStatus?: ComponentStatus;
  deliverNotifications: boolean;
  startedAt?: Date;
  scheduledFor?: Date;
  scheduledUntil?: Date;
  autoTransition?: boolean;
  actor: string;
}

export async function createIncident(input: CreateIncidentInput): Promise<IncidentWithDetail> {
  const incidentId = newId('inc');
  const updateId = newId('upd');

  await transaction(async (tx) => {
    // Referential integrity for component_ids is checked explicitly rather than
    // left to the FK, so the caller gets a 422 naming the bad id instead of a
    // generic constraint violation.
    if (input.componentIds.length > 0) {
      const { rows } = await tx.query<{ id: string }>(
        `SELECT id FROM components WHERE page_id = $1 AND id = ANY($2::text[])`,
        [input.pageId, input.componentIds],
      );
      const known = new Set(rows.map((r) => r.id));
      const unknown = input.componentIds.filter((id) => !known.has(id));
      if (unknown.length > 0) throw new UnknownComponentError(unknown);
    }

    await tx.query(
      `INSERT INTO incidents (id, page_id, kind, name, status, impact, shortlink, started_at,
                              scheduled_for, scheduled_until, auto_transition, created_by, resolved_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [
        incidentId,
        input.pageId,
        input.kind,
        input.name,
        input.status,
        input.impact,
        newShortlink(),
        input.startedAt ?? new Date(),
        input.scheduledFor ?? null,
        input.scheduledUntil ?? null,
        input.autoTransition ?? false,
        input.actor,
        isTerminalStatus(input.status) ? new Date() : null,
      ],
    );

    await tx.query(
      `INSERT INTO incident_updates (id, incident_id, status, body, deliver_notifications, author)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [updateId, incidentId, input.status, input.body, input.deliverNotifications, input.actor],
    );

    for (const componentId of input.componentIds) {
      await tx.query(
        `INSERT INTO incident_components (incident_id, component_id, status_at_time) VALUES ($1, $2, $3)`,
        [incidentId, componentId, input.componentStatus ?? null],
      );
    }
  });

  if (input.componentStatus && input.componentIds.length > 0) {
    await setComponentStatuses(input.componentIds, input.componentStatus, input.actor, incidentId);
  }

  const created = await getIncident(input.pageId, incidentId, true);
  if (!created) throw new Error('incident vanished immediately after creation');
  return created;
}

export class UnknownComponentError extends Error {
  readonly componentIds: string[];
  constructor(componentIds: string[]) {
    super(`unknown component ids: ${componentIds.join(', ')}`);
    this.name = 'UnknownComponentError';
    this.componentIds = componentIds;
  }
}

export interface AddUpdateInput {
  pageId: string;
  incidentId: string;
  status?: AnyStatus;
  body: string;
  name?: string;
  impact?: Impact;
  componentIds?: readonly string[];
  componentStatus?: ComponentStatus;
  deliverNotifications: boolean;
  visible?: boolean;
  actor: string;
}

export async function addIncidentUpdate(input: AddUpdateInput): Promise<{ incident: IncidentWithDetail; updateId: string } | null> {
  const updateId = newId('upd');

  const applied = await transaction(async (tx) => {
    const current = (
      await tx.query<IncidentRecord>(`SELECT * FROM incidents WHERE page_id = $1 AND id = $2 FOR UPDATE`, [
        input.pageId,
        input.incidentId,
      ])
    ).rows[0];
    if (!current) return false;

    const nextStatus = input.status ?? current.status;
    const nowTerminal = isTerminalStatus(nextStatus);

    await tx.query(
      `UPDATE incidents SET
         name = COALESCE($3, name),
         status = $4,
         impact = COALESCE($5, impact),
         visible = COALESCE($6, visible),
         resolved_at = CASE WHEN $7::boolean THEN COALESCE(resolved_at, now()) ELSE NULL END,
         updated_at = now()
       WHERE page_id = $1 AND id = $2`,
      [input.pageId, input.incidentId, input.name ?? null, nextStatus, input.impact ?? null, input.visible ?? null, nowTerminal],
    );

    await tx.query(
      `INSERT INTO incident_updates (id, incident_id, status, body, deliver_notifications, author)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [updateId, input.incidentId, nextStatus, input.body, input.deliverNotifications, input.actor],
    );

    if (input.componentIds) {
      await tx.query(`DELETE FROM incident_components WHERE incident_id = $1`, [input.incidentId]);
      for (const componentId of input.componentIds) {
        await tx.query(
          `INSERT INTO incident_components (incident_id, component_id, status_at_time) VALUES ($1, $2, $3)`,
          [input.incidentId, componentId, input.componentStatus ?? null],
        );
      }
    }
    return true;
  });

  if (!applied) return null;

  if (input.componentStatus && input.componentIds && input.componentIds.length > 0) {
    await setComponentStatuses(input.componentIds, input.componentStatus, input.actor, input.incidentId);
  }

  const incident = await getIncident(input.pageId, input.incidentId, true);
  if (!incident) return null;
  return { incident, updateId };
}

/**
 * Restore components to operational when an incident closes -- but only the
 * ones this incident actually touched, and only if no *other* open incident
 * still claims them. Blindly setting everything green at resolve time is how a
 * status page ends up lying during overlapping outages.
 */
export async function restoreComponentsAfterResolve(incidentId: string, actor: string): Promise<string[]> {
  const rows = await query<{ component_id: string }>(
    `SELECT ic.component_id
       FROM incident_components ic
      WHERE ic.incident_id = $1
        AND NOT EXISTS (
          SELECT 1 FROM incident_components other
            JOIN incidents oi ON oi.id = other.incident_id
           WHERE other.component_id = ic.component_id
             AND other.incident_id <> $1
             AND oi.status NOT IN ('resolved', 'completed', 'postmortem')
        )`,
    [incidentId],
  );
  const ids = rows.map((r) => r.component_id);
  await setComponentStatuses(ids, 'operational', actor, incidentId);
  return ids;
}

export async function activeIncidentImpacts(pageId: string): Promise<Impact[]> {
  const rows = await query<{ impact: Impact }>(
    `SELECT impact FROM incidents
      WHERE page_id = $1 AND kind = 'incident' AND visible = TRUE
        AND status NOT IN ('resolved', 'postmortem')`,
    [pageId],
  );
  return rows.map((r) => r.impact);
}

export async function maintenanceInProgress(pageId: string): Promise<boolean> {
  const row = await queryOne<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM incidents
        WHERE page_id = $1 AND kind = 'maintenance' AND visible = TRUE
          AND status IN ('in_progress', 'verifying')
     ) AS exists`,
    [pageId],
  );
  return row?.exists ?? false;
}

export async function deleteIncident(pageId: string, id: string): Promise<boolean> {
  const rows = await query(`DELETE FROM incidents WHERE page_id = $1 AND id = $2 RETURNING id`, [pageId, id]);
  return rows.length > 0;
}
