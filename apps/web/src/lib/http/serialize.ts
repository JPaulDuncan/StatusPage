import type { ComponentRecord, ComponentGroupRecord } from '@/lib/repo/components';
import type { IncidentWithDetail } from '@/lib/repo/incidents';
import type { SubscriberRecord } from '@/lib/repo/subscribers';
import type { PageRecord } from '@/lib/repo/page';
import { maskEmail, maskUrl } from '@/lib/security/redact';

/**
 * Explicit serialisers, one per resource.
 *
 * Returning database rows directly is the single most common way private
 * columns leak: someone adds `password_hash` or `created_ip_hash` to a table
 * and it silently appears in an API response. Listing every exposed field by
 * hand makes that impossible without an intentional edit here.
 */

export function serializePage(page: PageRecord) {
  return {
    id: page.id,
    name: page.name,
    headline: page.headline,
    about: page.about,
    support_url: page.support_url,
    time_zone: page.time_zone,
  };
}

export function serializeComponent(component: ComponentRecord) {
  return {
    id: component.id,
    name: component.name,
    description: component.description,
    status: component.status,
    group_id: component.group_id,
    position: component.position,
    showcase: component.showcase,
    only_show_if_degraded: component.only_show_if_degraded,
    created_at: component.created_at.toISOString(),
    updated_at: component.updated_at.toISOString(),
  };
}

export function serializeComponentGroup(group: ComponentGroupRecord) {
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    position: group.position,
    collapsed: group.collapsed,
  };
}

export function serializeIncident(incident: IncidentWithDetail) {
  return {
    id: incident.id,
    kind: incident.kind,
    name: incident.name,
    status: incident.status,
    impact: incident.impact,
    shortlink: incident.shortlink,
    started_at: incident.started_at.toISOString(),
    resolved_at: incident.resolved_at?.toISOString() ?? null,
    scheduled_for: incident.scheduled_for?.toISOString() ?? null,
    scheduled_until: incident.scheduled_until?.toISOString() ?? null,
    created_at: incident.created_at.toISOString(),
    updated_at: incident.updated_at.toISOString(),
    component_ids: incident.component_ids,
    incident_updates: incident.updates.map((u) => ({
      id: u.id,
      status: u.status,
      body: u.body,
      display_at: u.display_at.toISOString(),
      created_at: u.created_at.toISOString(),
    })),
  };
}

/**
 * Subscriber contact details are masked even for callers holding
 * `subscribers:read`.
 *
 * The scope exists so an operator can see *that* they have 1,200 subscribers
 * and manage them by id -- not so that an API key, or an MCP client feeding a
 * model, can exfiltrate a mailing list. Unmasking is a deliberate export flow
 * behind `subscribers:write`, not a side effect of listing.
 */
export function serializeSubscriber(subscriber: SubscriberRecord) {
  return {
    id: subscriber.id,
    kind: subscriber.kind,
    endpoint: subscriber.kind === 'email' ? maskEmail(subscriber.endpoint) : maskUrl(subscriber.endpoint),
    component_ids: subscriber.component_ids,
    confirmed: subscriber.confirmed_at !== null,
    quarantined: subscriber.quarantined_at !== null,
    created_at: subscriber.created_at.toISOString(),
  };
}
