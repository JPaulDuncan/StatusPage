import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  type ComponentDto,
  type IncidentDto,
  type StatusPageClient,
  type SummaryDto,
} from './client.js';
import { fenceUntrusted, redactSecrets, sanitizeText, UNTRUSTED_PREAMBLE } from './safety.js';

/**
 * Tool surface.
 *
 * Three rules shape what is here and what is not.
 *
 * 1. Only tools the credential can actually use are registered. The server
 *    calls /api/v1/me at startup, and a key without `incidents:write` never
 *    sees `create_incident`. An unusable tool is worse than a missing one: the
 *    model will try it, fail, and retry.
 *
 * 2. Mutating tools require `confirm: true`. It is a speed bump, not a security
 *    control -- a model can set a boolean -- but it means an incident is never
 *    published by a tool call that was *almost* right, and it gives a human
 *    reviewing the transcript an explicit intent marker.
 *
 * 3. Some capabilities are deliberately absent, no matter what the key allows:
 *    deleting incidents or components (destroys published history),
 *    reading or exporting subscribers (a mailing list is not agent-appropriate
 *    data), the audit log (contains operator identities), and API key
 *    management (an agent that can mint credentials can escalate itself).
 *    Those stay in the human console.
 */

export interface ToolContext {
  client: StatusPageClient;
  scopes: Set<string>;
  writable: boolean;
}

const CONFIRM = z
  .boolean()
  .describe('Must be true. Set only after the change has been agreed with a human operator.');

/**
 * Tool annotations, as three named shapes rather than eleven object literals.
 *
 * `openWorldHint` is true throughout: every tool talks to a remote status page
 * whose contents change under us. `destructiveHint` is false throughout because
 * nothing here destroys data -- the tools that would (deleting an incident or a
 * component) are not exposed at all.
 */
const READS = { readOnlyHint: true, openWorldHint: true } as const;
const WRITES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true } as const;
/** For writes that converge on a fixed end state: setting a status, resolving. */
const WRITES_IDEMPOTENT = { ...WRITES, idempotentHint: true } as const;

/** Names appear in incident titles and component names; cap them consistently. */
const NAME_LIMIT = 200;

/** Both listing tools page the same way; keep the convention in one place. */
function listQuery(limit: number, unresolvedOnly: boolean): string {
  const query = new URLSearchParams({ page: '1', per_page: String(limit) });
  if (unresolvedOnly) query.set('unresolved', 'true');
  return query.toString();
}

export function registerTools(server: McpServer, ctx: ToolContext): string[] {
  const registered: string[] = [];
  const can = (scope: string) => ctx.scopes.has(scope);
  const canWrite = (scope: string) => ctx.writable && ctx.scopes.has(scope);

  if (can('status:read')) {
    server.registerTool(
      'get_status_summary',
      {
        title: 'Get status summary',
        description:
          'Current overall status of the page: the headline indicator, every component and its status, ' +
          'open incidents, and maintenance windows that are active or upcoming. Start here.',
        inputSchema: {},
        annotations: READS,
      },
      async () => {
        const summary = await ctx.client.get<SummaryDto>('/api/v1/summary');
        const lines = [
          `Page: ${sanitizeText(summary.page.name, NAME_LIMIT)}`,
          `Overall: ${summary.status.indicator} - ${summary.status.description}`,
          '',
          'Components:',
          ...summary.components.map((c) => `  - ${sanitizeText(c.name, NAME_LIMIT)}: ${c.status}`),
        ];

        if (summary.incidents.length > 0) {
          lines.push('', `Open incidents (${summary.incidents.length}):`);
          for (const incident of summary.incidents) lines.push(renderIncident(incident));
        } else {
          lines.push('', 'No open incidents.');
        }

        if (summary.scheduled_maintenances.length > 0) {
          lines.push('', `Maintenance windows (${summary.scheduled_maintenances.length}):`);
          for (const window of summary.scheduled_maintenances) lines.push(renderIncident(window));
        }

        return textResult(lines.join('\n'), summary.incidents.length > 0 || summary.scheduled_maintenances.length > 0);
      },
    );
    registered.push('get_status_summary');
  }

  if (can('components:read')) {
    server.registerTool(
      'list_components',
      {
        title: 'List components',
        description: 'Every component on the status page with its id and current status. Ids are needed by the write tools.',
        inputSchema: {},
        annotations: READS,
      },
      async () => {
        const { components } = await ctx.client.get<{ components: ComponentDto[] }>('/api/v1/components');
        const lines = components.map(
          (c) => `${c.id}  ${c.status.padEnd(21)} ${sanitizeText(c.name, NAME_LIMIT)}${c.description ? ` -- ${sanitizeText(c.description, 300)}` : ''}`,
        );
        return textResult(lines.length > 0 ? lines.join('\n') : 'No components are configured.', true);
      },
    );
    registered.push('list_components');

    server.registerTool(
      'get_component_uptime',
      {
        title: 'Get component uptime',
        description:
          'Daily uptime for one component over a window of days. Maintenance windows are excluded from the ' +
          'calculation; partial outages count as half-up.',
        inputSchema: {
          component_id: z.string().describe('Component id, e.g. cmp_4k7q2m9x...'),
          days: z.number().int().min(1).max(365).default(90).describe('Window length in days.'),
        },
        annotations: READS,
      },
      async ({ component_id, days }) => {
        const result = await ctx.client.get<{
          uptime: number | null;
          daily: Array<{ date: string; uptime: number | null; worst_status: string; down_seconds: number }>;
        }>(`/api/v1/components/${encodeURIComponent(component_id)}/uptime?days=${days}`);

        const degraded = result.daily.filter((d) => d.worst_status !== 'operational');
        const lines = [
          `Uptime over ${days} days: ${result.uptime === null ? 'no data' : `${(result.uptime * 100).toFixed(3)}%`}`,
          degraded.length === 0
            ? 'No degraded days in the window.'
            : `Degraded days (${degraded.length}):\n` +
              degraded.map((d) => `  ${d.date}  ${d.worst_status}  ${Math.round(d.down_seconds / 60)} min down`).join('\n'),
        ];
        return textResult(lines.join('\n'), false);
      },
    );
    registered.push('get_component_uptime');
  }

  if (can('incidents:read')) {
    server.registerTool(
      'list_incidents',
      {
        title: 'List incidents',
        description: 'Incidents, newest first. Use unresolved=true for what is currently open.',
        inputSchema: {
          unresolved: z.boolean().default(false).describe('Only incidents that have not been resolved.'),
          limit: z.number().int().min(1).max(50).default(10).describe('How many to return.'),
        },
        annotations: READS,
      },
      async ({ unresolved, limit }) => {
        const { incidents } = await ctx.client.get<{ incidents: IncidentDto[] }>(
          `/api/v1/incidents?${listQuery(limit, unresolved)}`,
        );
        if (incidents.length === 0) return textResult('No incidents match.', false);
        return textResult(incidents.map((i) => renderIncident(i)).join('\n\n'), true);
      },
    );
    registered.push('list_incidents');

    server.registerTool(
      'get_incident',
      {
        title: 'Get incident',
        description: 'One incident with its full update timeline.',
        inputSchema: { incident_id: z.string().describe('Incident id or shortlink.') },
        annotations: READS,
      },
      async ({ incident_id }) => {
        const { incident } = await ctx.client.get<{ incident: IncidentDto }>(
          `/api/v1/incidents/${encodeURIComponent(incident_id)}`,
        );
        return textResult(renderIncident(incident, true), true);
      },
    );
    registered.push('get_incident');
  }

  if (can('maintenances:read')) {
    server.registerTool(
      'list_maintenances',
      {
        title: 'List maintenance windows',
        description: 'Scheduled maintenance windows, newest first.',
        inputSchema: {
          upcoming_only: z.boolean().default(false).describe('Only windows that have not completed.'),
          limit: z.number().int().min(1).max(50).default(10),
        },
        annotations: READS,
      },
      async ({ upcoming_only, limit }) => {
        const { scheduled_maintenances } = await ctx.client.get<{ scheduled_maintenances: IncidentDto[] }>(
          `/api/v1/scheduled-maintenances?${listQuery(limit, upcoming_only)}`,
        );
        if (scheduled_maintenances.length === 0) return textResult('No maintenance windows match.', false);
        return textResult(scheduled_maintenances.map((m) => renderIncident(m)).join('\n\n'), true);
      },
    );
    registered.push('list_maintenances');
  }

  if (canWrite('components:write')) {
    server.registerTool(
      'set_component_status',
      {
        title: 'Set component status',
        description:
          'Change one component\'s status. This is immediately visible to the public and may notify subscribers. ' +
          'Prefer creating or updating an incident, which sets component status as a side effect and leaves an explanation.',
        inputSchema: {
          component_id: z.string(),
          status: z
            .enum(['operational', 'degraded_performance', 'partial_outage', 'major_outage', 'under_maintenance'])
            .describe('New status.'),
          confirm: CONFIRM,
        },
        annotations: WRITES_IDEMPOTENT,
      },
      async ({ component_id, status, confirm }) => {
        if (!confirm) return refusal('set_component_status');
        const { component } = await ctx.client.patch<{ component: ComponentDto }>(
          `/api/v1/components/${encodeURIComponent(component_id)}`,
          { status },
        );
        return textResult(`Component "${sanitizeText(component.name, NAME_LIMIT)}" is now ${component.status}.`, false);
      },
    );
    registered.push('set_component_status');
  }

  if (canWrite('incidents:write')) {
    server.registerTool(
      'create_incident',
      {
        title: 'Open an incident',
        description:
          'Publish a new incident. This appears on the public status page immediately and, unless notifications are ' +
          'suppressed, emails every confirmed subscriber. Write the body for customers, not for engineers.',
        inputSchema: {
          name: z.string().min(1).max(200).describe('Short public title, e.g. "Elevated API error rates".'),
          body: z.string().min(1).max(10_000).describe('First update. What is affected and what is being done.'),
          impact: z.enum(['none', 'minor', 'major', 'critical']).default('minor'),
          status: z.enum(['investigating', 'identified', 'monitoring']).default('investigating'),
          component_ids: z.array(z.string()).max(50).default([]).describe('Affected component ids.'),
          component_status: z
            .enum(['degraded_performance', 'partial_outage', 'major_outage'])
            .optional()
            .describe('If set, the listed components are moved to this status.'),
          deliver_notifications: z.boolean().default(true).describe('Set false for a correction or a test.'),
          confirm: CONFIRM,
        },
        annotations: WRITES,
      },
      async (args) => {
        if (!args.confirm) return refusal('create_incident');
        const { confirm: _confirm, ...payload } = args;
        const { incident } = await ctx.client.post<{ incident: IncidentDto }>('/api/v1/incidents', payload);
        return textResult(
          `Published incident ${incident.id} ("${sanitizeText(incident.name, NAME_LIMIT)}") with status ${incident.status} and impact ${incident.impact}.`,
          false,
        );
      },
    );
    registered.push('create_incident');

    server.registerTool(
      'post_incident_update',
      {
        title: 'Post an incident update',
        description:
          'Add an update to an open incident, optionally moving it forward through its lifecycle ' +
          '(investigating -> identified -> monitoring -> resolved).',
        inputSchema: {
          incident_id: z.string(),
          body: z.string().min(1).max(10_000).describe('The update text, written for customers.'),
          status: z.enum(['investigating', 'identified', 'monitoring', 'resolved']).optional(),
          impact: z.enum(['none', 'minor', 'major', 'critical']).optional(),
          deliver_notifications: z.boolean().default(true),
          confirm: CONFIRM,
        },
        annotations: WRITES,
      },
      async (args) => {
        if (!args.confirm) return refusal('post_incident_update');
        const { confirm: _confirm, incident_id, ...payload } = args;
        const { incident } = await ctx.client.patch<{ incident: IncidentDto }>(
          `/api/v1/incidents/${encodeURIComponent(incident_id)}`,
          payload,
        );
        return textResult(`Incident ${incident.id} updated; status is now ${incident.status}.`, false);
      },
    );
    registered.push('post_incident_update');

    server.registerTool(
      'resolve_incident',
      {
        title: 'Resolve an incident',
        description:
          'Close an incident and return its components to operational (unless another open incident still claims them). ' +
          'Requires a closing message.',
        inputSchema: {
          incident_id: z.string(),
          body: z.string().min(1).max(10_000).describe('Closing update: what happened and what was done.'),
          deliver_notifications: z.boolean().default(true),
          confirm: CONFIRM,
        },
        annotations: WRITES_IDEMPOTENT,
      },
      async ({ incident_id, body, deliver_notifications, confirm }) => {
        if (!confirm) return refusal('resolve_incident');
        const { incident } = await ctx.client.patch<{ incident: IncidentDto }>(
          `/api/v1/incidents/${encodeURIComponent(incident_id)}`,
          { status: 'resolved', body, deliver_notifications },
        );
        return textResult(`Incident ${incident.id} resolved.`, false);
      },
    );
    registered.push('resolve_incident');
  }

  if (canWrite('maintenances:write')) {
    server.registerTool(
      'schedule_maintenance',
      {
        title: 'Schedule maintenance',
        description: 'Announce a maintenance window. Times are ISO 8601 with an explicit offset or Z.',
        inputSchema: {
          name: z.string().min(1).max(200),
          body: z.string().min(1).max(10_000).describe('What will happen and what customers should expect.'),
          scheduled_for: z.string().describe('Start, ISO 8601, e.g. 2026-01-05T22:00:00Z'),
          scheduled_until: z.string().describe('End, ISO 8601. Must be after the start and within 30 days of it.'),
          component_ids: z.array(z.string()).max(50).default([]),
          deliver_notifications: z.boolean().default(true),
          confirm: CONFIRM,
        },
        annotations: WRITES,
      },
      async (args) => {
        if (!args.confirm) return refusal('schedule_maintenance');
        const { confirm: _confirm, ...payload } = args;
        const { scheduled_maintenance } = await ctx.client.post<{ scheduled_maintenance: IncidentDto }>(
          '/api/v1/scheduled-maintenances',
          payload,
        );
        return textResult(`Scheduled maintenance ${scheduled_maintenance.id} ("${sanitizeText(args.name, NAME_LIMIT)}").`, false);
      },
    );
    registered.push('schedule_maintenance');
  }

  return registered;
}

function renderIncident(incident: IncidentDto, withAllUpdates = false): string {
  const header = [
    `[${incident.id}] ${sanitizeText(incident.name, 300)}`,
    `  status=${incident.status} impact=${incident.impact} started=${incident.started_at}`,
    incident.resolved_at ? `  resolved=${incident.resolved_at}` : null,
    incident.scheduled_for ? `  window=${incident.scheduled_for} .. ${incident.scheduled_until ?? '?'}` : null,
    incident.component_ids.length > 0 ? `  components=${incident.component_ids.join(', ')}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const updates = withAllUpdates ? incident.incident_updates : incident.incident_updates.slice(0, 1);
  const rendered = updates.map((u) => `  ${u.display_at} (${u.status}):\n${indent(fenceUntrusted('incident-update', u.body))}`);

  return [header, ...rendered].join('\n');
}

function indent(text: string): string {
  return text
    .split('\n')
    .map((l) => `    ${l}`)
    .join('\n');
}

function textResult(text: string, containsUntrusted: boolean) {
  const body = containsUntrusted ? `${UNTRUSTED_PREAMBLE}\n\n${text}` : text;
  return { content: [{ type: 'text' as const, text: redactSecrets(body) }] };
}

function refusal(tool: string) {
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text:
          `${tool} was called with confirm=false, so nothing was changed. ` +
          'Confirm the intended change with a human operator, then call again with confirm=true.',
      },
    ],
  };
}
