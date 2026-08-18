import { guard } from '@/lib/http/guard';
import { handler, json, readJson } from '@/lib/http/respond';
import { createComponent, listComponents } from '@/lib/repo/components';
import { getPage } from '@/lib/repo/page';
import { serializeComponent } from '@/lib/http/serialize';
import { createComponentSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export const GET = handler(async (request) => {
  await guard(request, { scope: 'components:read', allowAnonymous: true, mutating: false });
  const page = await getPage();
  const components = await listComponents(page.id);
  return json({ components: components.map(serializeComponent) });
});

export const POST = handler(async (request) => {
  const ctx = await guard(request, { scope: 'components:write' });
  const body = await readJson(request, createComponentSchema);
  const page = await getPage();

  const component = await createComponent({
    pageId: page.id,
    name: body.name,
    description: body.description ?? null,
    status: body.status,
    groupId: body.group_id ?? null,
    position: body.position,
    showcase: body.showcase,
    onlyShowIfDegraded: body.only_show_if_degraded,
    actor: ctx.principal.label,
  });

  await ctx.audit({
    action: 'component.create',
    targetType: 'component',
    targetId: component.id,
    metadata: { name: component.name, status: component.status },
  });

  return json({ component: serializeComponent(component) }, { status: 201 });
});
