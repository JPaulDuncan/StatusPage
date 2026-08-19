import { currentUser } from '@/lib/auth/session';
import { getMfaState } from '@/lib/repo/mfa';
import { env } from '@/lib/env';
import { MfaPanel } from './MfaPanel';
import { PasswordPanel } from './PasswordPanel';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function SecurityPage() {
  const user = await currentUser();
  const mfa = user ? await getMfaState(user.id) : null;

  return (
    <>
      <section className="card">
        <header>Two-factor authentication</header>
        <div className="body">
          <MfaPanel
            enrolled={mfa?.enrolled ?? false}
            required={env().REQUIRE_MFA}
            recoveryRemaining={mfa?.recoveryCodesRemaining ?? 0}
          />
        </div>
      </section>

      <section className="card">
        <header>Password</header>
        <div className="body">
          <PasswordPanel />
        </div>
      </section>
    </>
  );
}
