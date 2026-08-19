import { ApiError } from '@/lib/http/errors';
import { canTransition } from '@/lib/domain/incidents';
import { isTerminalStatus, type ComponentStatus, type Impact } from '@/lib/domain/status';
import {
  addIncidentUpdate,
  createIncident,
  getIncident,
  listIncidents,
  restoreComponentsAfterResolve,
  UnknownComponentError,
  type IncidentWithDetail,
} from '@/lib/repo/incidents';
import { serializeIncident } from '@/lib/http/serialize';
import type { Principal } from '@/lib/http/guard';
import { enqueueDeliveries } from '@/lib/repo/subscribers';
import type { AnyStatus } from '@/lib/domain/incidents';

/**
 * Incident write logic shared by the REST API and (through it) the MCP server.
 *
 * Putting the lifecycle rules, the component side effects and the notification
 * fan-out here -- rather than in the route handlers -- means there is exactly
 * one place where "resolving an incident" is defined. A second implementation
 * for the MCP surface is how the two drift until an agent can do something an
 * operator cannot.
 */

export interface OpenIncidentInput {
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

export async function openIncident(input: OpenIncidentInput): Promise<IncidentWithDetail> {
  let incident: IncidentWithDetail;
  try {
    incident = await createIncident(input);
  } catch (err) {
    if (err instanceof UnknownComponentError) {
      throw ApiError.validation(err.componentIds.map((id) => ({ field: 'component_ids', message: `unknown component ${id}` })));
    }
    throw err;
  }

  if (input.deliverNotifications) {
    const first = incident.updates[0];
    if (first) {
      await enqueueDeliveries({
        pageId: input.pageId,
        incidentUpdateId: first.id,
        componentIds: incident.component_ids,
      });
    }
  }
  return incident;
}

export interface PostUpdateInput {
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
  reopen: boolean;
  actor: string;
}

export async function postIncidentUpdate(input: PostUpdateInput): Promise<IncidentWithDetail> {
  const current = await getIncident(input.pageId, input.incidentId, true);
  if (!current) throw ApiError.notFound('No such incident.');

  if (input.status) {
    const check = canTransition(current.kind, current.status, input.status, { reopen: input.reopen });
    if (!check.ok) throw ApiError.conflict(check.reason ?? 'Invalid status transition.');
  }

  const result = await addIncidentUpdate({
    pageId: input.pageId,
    incidentId: input.incidentId,
    status: input.status,
    body: input.body,
    name: input.name,
    impact: input.impact,
    componentIds: input.componentIds,
    componentStatus: input.componentStatus,
    deliverNotifications: input.deliverNotifications,
    visible: input.visible,
    actor: input.actor,
  });
  if (!result) throw ApiError.notFound('No such incident.');

  // Closing an incident returns its components to operational unless another
  // open incident still claims them.
  const becameTerminal = input.status && isTerminalStatus(input.status) && !isTerminalStatus(current.status);
  if (becameTerminal && !input.componentStatus) {
    await restoreComponentsAfterResolve(input.incidentId, input.actor);
  }

  if (input.deliverNotifications) {
    await enqueueDeliveries({
      pageId: input.pageId,
      incidentUpdateId: result.updateId,
      componentIds: result.incident.component_ids,
    });
  }

  return result.incident;
}

export interface IncidentListQuery {
  page: number;
  per_page: number;
  status?: string | undefined;
  unresolved?: boolean | undefined;
}

export interface IncidentListPage {
  items: ReturnType<typeof serializeIncident>[];
  pagination: { page: number; per_page: number; total: number };
}

/**
 * The listing behind `GET /api/v1/incidents` and
 * `GET /api/v1/scheduled-maintenances`, which differ only in scope, kind and
 * the key they publish the array under.
 *
 * It exists mainly to own one rule in one place: unpublished records are served
 * to authenticated callers and to nobody else. That invariant was previously
 * written out per route, which is exactly the sort of thing that survives four
 * copies and quietly loses the fifth.
 */
export async function listIncidentsPage(input: {
  pageId: string;
  kind: 'incident' | 'maintenance';
  query: IncidentListQuery;
  principal: Principal;
}): Promise<IncidentListPage> {
  const { items, total } = await listIncidents({
    pageId: input.pageId,
    kind: input.kind,
    status: input.query.status,
    unresolved: input.query.unresolved,
    page: input.query.page,
    perPage: input.query.per_page,
    includeHidden: input.principal.type !== 'anonymous',
  });

  return {
    items: items.map(serializeIncident),
    pagination: { page: input.query.page, per_page: input.query.per_page, total },
  };
}
