import { z } from 'zod';
import { COMPONENT_STATUSES, IMPACTS, INCIDENT_STATUSES, MAINTENANCE_STATUSES } from './domain/status';
import { looksLikeId } from './ids';
import { SCOPES } from './auth/scopes';

/**
 * Every request body and query string in the API is parsed by one of these
 * schemas. Validation is not only a data-quality concern here: `.strict()`
 * rejects unknown keys, which is what stops a client from smuggling
 * `{"role":"owner"}` into an endpoint that spreads its input into an UPDATE.
 */

/**
 * Text normalisation applied to every free-text field.
 *
 * Strips C0/C1 control characters (tab and newline survive) and Unicode
 * bidirectional overrides. Bidi marks matter specifically: they let an incident
 * title render as something different from what is stored, which is a neat way
 * to make a status page say the opposite of what an operator approved.
 */
const CONTROL_CHARS = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f]', 'g');
const BIDI_CHARS = new RegExp('[\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]', 'g');

export const safeText = (max: number, min = 1) =>
  z
    .string()
    .transform((s) => s.normalize('NFC').replace(CONTROL_CHARS, '').replace(BIDI_CHARS, '').trim())
    .pipe(z.string().min(min).max(max));

export const idSchema = (prefix?: Parameters<typeof looksLikeId>[1]) =>
  z.string().refine((v) => looksLikeId(v, prefix), { message: 'not a valid identifier' });

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .email()
  // Deliverability aside, an address containing a newline is a mail-header
  // injection attempt and must never reach the mailer.
  .refine((v) => !/[\r\n\t]/.test(v), { message: 'contains illegal characters' });

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  per_page: z.coerce.number().int().min(1).max(100).default(25),
});

export const componentStatusSchema = z.enum(COMPONENT_STATUSES);
export const incidentStatusSchema = z.enum(INCIDENT_STATUSES);
export const maintenanceStatusSchema = z.enum(MAINTENANCE_STATUSES);
export const impactSchema = z.enum(IMPACTS);
export const scopeSchema = z.enum(SCOPES);

const componentIdList = z.array(idSchema('cmp')).max(200);

export const createComponentSchema = z
  .object({
    name: safeText(120),
    description: safeText(1000, 0).optional().nullable(),
    status: componentStatusSchema.default('operational'),
    group_id: idSchema('grp').nullable().optional(),
    position: z.number().int().min(0).max(10_000).optional(),
    showcase: z.boolean().default(true),
    only_show_if_degraded: z.boolean().default(false),
  })
  .strict();

export const updateComponentSchema = createComponentSchema.partial().strict();

export const createComponentGroupSchema = z
  .object({
    name: safeText(120),
    description: safeText(1000, 0).optional().nullable(),
    position: z.number().int().min(0).max(10_000).optional(),
    collapsed: z.boolean().default(false),
  })
  .strict();

export const createIncidentSchema = z
  .object({
    name: safeText(200),
    status: incidentStatusSchema.default('investigating'),
    impact: impactSchema.default('minor'),
    body: safeText(10_000),
    component_ids: componentIdList.default([]),
    /** Optional component status to apply while the incident is open. */
    component_status: componentStatusSchema.optional(),
    deliver_notifications: z.boolean().default(true),
    started_at: z.coerce.date().optional(),
  })
  .strict();

export const updateIncidentSchema = z
  .object({
    name: safeText(200).optional(),
    status: incidentStatusSchema.optional(),
    impact: impactSchema.optional(),
    body: safeText(10_000).optional(),
    component_ids: componentIdList.optional(),
    component_status: componentStatusSchema.optional(),
    deliver_notifications: z.boolean().default(true),
    /** Required to move an incident backwards through its lifecycle. */
    reopen: z.boolean().default(false),
    visible: z.boolean().optional(),
  })
  .strict();

export const createMaintenanceSchema = z
  .object({
    name: safeText(200),
    body: safeText(10_000),
    scheduled_for: z.coerce.date(),
    scheduled_until: z.coerce.date(),
    component_ids: componentIdList.default([]),
    auto_transition: z.boolean().default(false),
    deliver_notifications: z.boolean().default(true),
  })
  .strict()
  .refine((v) => v.scheduled_until > v.scheduled_for, {
    message: 'scheduled_until must be after scheduled_for',
    path: ['scheduled_until'],
  })
  .refine((v) => v.scheduled_until.getTime() - v.scheduled_for.getTime() <= 30 * 86_400_000, {
    message: 'a maintenance window may not exceed 30 days',
    path: ['scheduled_until'],
  });

export const updateMaintenanceSchema = z
  .object({
    name: safeText(200).optional(),
    body: safeText(10_000).optional(),
    status: maintenanceStatusSchema.optional(),
    scheduled_for: z.coerce.date().optional(),
    scheduled_until: z.coerce.date().optional(),
    component_ids: componentIdList.optional(),
    deliver_notifications: z.boolean().default(true),
    reopen: z.boolean().default(false),
  })
  .strict();

export const subscribeEmailSchema = z
  .object({
    email: emailSchema,
    component_ids: componentIdList.default([]),
  })
  .strict();

export const subscribeWebhookSchema = z
  .object({
    endpoint: z.string().url().max(2000),
    component_ids: componentIdList.default([]),
  })
  .strict();

export const loginSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1).max(200),
  })
  .strict();

export const createApiKeySchema = z
  .object({
    name: safeText(80),
    description: safeText(300, 0).optional().nullable(),
    scopes: z.array(scopeSchema).min(1).max(SCOPES.length),
    expires_in_days: z.number().int().min(1).max(730).optional(),
  })
  .strict();

export const incidentQuerySchema = paginationSchema.extend({
  kind: z.enum(['incident', 'maintenance']).optional(),
  status: z.string().max(40).optional(),
  unresolved: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export const uptimeQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).default(90),
});
