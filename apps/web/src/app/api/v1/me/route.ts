import { guard } from '@/lib/http/guard';
import { handler, json } from '@/lib/http/respond';
import { getPage } from '@/lib/repo/page';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * GET /api/v1/me -- credential introspection.
 *
 * Exists so a client can discover what it is allowed to do instead of finding
 * out by attempting it. The MCP server uses this at startup to decide which
 * tools to advertise: a read-only key never sees a `create_incident` tool, so
 * the model is not offered a capability it would only be denied.
 *
 * It returns the caller's own scopes and nothing about anyone else's.
 */
export const GET = handler(async (request) => {
  const ctx = await guard(request, { mutating: false, allowAnonymous: true });
  const page = await getPage();

  return json({
    principal: {
      type: ctx.principal.type,
      // Deliberately not the key id or the user id: a credential does not need
      // its own database identifier, and echoing it invites logging it.
      label: ctx.principal.type === 'anonymous' ? null : ctx.principal.label,
    },
    scopes: [...ctx.principal.scopes].sort(),
    page: { name: page.name, url: page.support_url },
  });
});
