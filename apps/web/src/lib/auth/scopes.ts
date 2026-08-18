/**
 * Scopes are the single vocabulary for authorisation. A user's role and an API
 * key's scope list both resolve to a `Set<Scope>`, and every route asks the same
 * question: does this principal hold the scope this endpoint requires?
 *
 * Read and write are separate scopes for every resource so that the common case
 * -- a monitoring bot or an MCP client that only needs to observe -- can be
 * issued a credential that is provably incapable of changing anything.
 */
export const SCOPES = [
  'status:read',
  'components:read',
  'components:write',
  'incidents:read',
  'incidents:write',
  'maintenances:read',
  'maintenances:write',
  'subscribers:read',
  'subscribers:write',
  'audit:read',
] as const;

export type Scope = (typeof SCOPES)[number];

export const SCOPE_DESCRIPTIONS: Record<Scope, string> = {
  'status:read': 'Read the public status summary.',
  'components:read': 'List components and their current status.',
  'components:write': 'Create, update, reorder and delete components.',
  'incidents:read': 'Read incidents and their update history.',
  'incidents:write': 'Open incidents, post updates and resolve them.',
  'maintenances:read': 'Read scheduled maintenance windows.',
  'maintenances:write': 'Schedule, start, and complete maintenance windows.',
  'subscribers:read': 'List subscribers (contact details are redacted).',
  'subscribers:write': 'Add and remove subscribers.',
  'audit:read': 'Read the audit log.',
};

export type Role = 'owner' | 'admin' | 'editor' | 'viewer';

/**
 * What an unauthenticated visitor may read.
 *
 * A status page is public by definition -- components, incidents and
 * maintenance windows are the product. Modelling that as a scope set held by
 * the anonymous principal, rather than as a per-route "this one skips auth"
 * flag, means the public surface is one list that can be reviewed in a single
 * place. Note what is absent: subscribers and the audit log.
 */
export const PUBLIC_SCOPES: readonly Scope[] = [
  'status:read',
  'components:read',
  'incidents:read',
  'maintenances:read',
];

const READ_SCOPES: Scope[] = [...PUBLIC_SCOPES];

const EDITOR_SCOPES: Scope[] = [
  ...READ_SCOPES,
  'components:write',
  'incidents:write',
  'maintenances:write',
  'subscribers:read',
];

const ADMIN_SCOPES: Scope[] = [...EDITOR_SCOPES, 'subscribers:write', 'audit:read'];

export const ROLE_SCOPES: Record<Role, readonly Scope[]> = {
  viewer: READ_SCOPES,
  editor: EDITOR_SCOPES,
  admin: ADMIN_SCOPES,
  owner: [...SCOPES],
};

export function isScope(value: string): value is Scope {
  return (SCOPES as readonly string[]).includes(value);
}

export function parseScopes(values: readonly string[]): Scope[] {
  const out = new Set<Scope>();
  for (const v of values) if (isScope(v)) out.add(v);
  return [...out];
}

/**
 * API keys may never exceed the authority of the user who minted them; an
 * `editor` cannot bootstrap an `audit:read` key for themselves.
 */
export function clampToRole(requested: readonly Scope[], role: Role): Scope[] {
  const allowed = new Set(ROLE_SCOPES[role]);
  return requested.filter((s) => allowed.has(s));
}
