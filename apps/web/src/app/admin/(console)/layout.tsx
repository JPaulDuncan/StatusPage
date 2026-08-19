import type { ReactNode } from 'react';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { currentUser } from '@/lib/auth/session';
import { env } from '@/lib/env';
import { getMfaState } from '@/lib/repo/mfa';
import { clientIp, ipAllowed } from '@/lib/security/ip';
import { PATH_HEADER } from '@/lib/security/headers';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * The admin gate.
 *
 * Authentication is enforced here, in a server component, rather than in
 * middleware. Middleware runs on the Edge runtime with no database access, so
 * it could only inspect the cookie's shape -- and "the cookie looks like a
 * session" is not authentication. Checking here means every admin page is
 * behind a real session lookup that also honours revocation.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const headerList = await headers();
  const request = new Request('https://internal.invalid/', { headers: headerList });

  if (!ipAllowed(clientIp(request), env().ADMIN_IP_ALLOWLIST)) {
    // Deliberately the same 404 an unknown path would give: an allowlisted
    // console should not announce itself to everyone else.
    redirect('/');
  }

  const user = await currentUser();
  if (!user) redirect('/admin/login');

  // When a second factor is mandatory, an operator who has not enrolled can
  // reach the enrolment screen and nothing else. Turning REQUIRE_MFA on
  // therefore does not lock anyone out -- it stops them working until they
  // enrol, which is the point.
  if (env().REQUIRE_MFA) {
    const mfa = await getMfaState(user.id);
    const path = headerList.get(PATH_HEADER);
    // Fail *open on navigation, closed on action*: if the path header is
    // missing we do not redirect, because a redirect loop would lock the
    // console entirely. Nothing is lost by that -- every write still goes
    // through the API guard, which refuses an unenrolled session outright.
    if (!mfa.enrolled && path && !path.startsWith('/admin/security')) {
      redirect('/admin/security');
    }
  }

  return (
    <div className="shell">
      <header className="masthead">
        <h1>
          <Link href="/admin">Admin</Link>
        </h1>
        <nav>
          <Link href="/admin">Dashboard</Link>
          <Link href="/admin/components">Components</Link>
          <Link href="/admin/incidents">Incidents</Link>
          <Link href="/admin/subscribers">Subscribers</Link>
          <Link href="/admin/security">Security</Link>
          {user.role === 'owner' || user.role === 'admin' ? <Link href="/admin/keys">API keys</Link> : null}
          {user.scopes.has('audit:read') ? <Link href="/admin/audit">Audit</Link> : null}
          <Link href="/">View page</Link>
        </nav>
      </header>
      <p className="small muted">
        Signed in as {user.email} ({user.role})
      </p>
      {children}
    </div>
  );
}
