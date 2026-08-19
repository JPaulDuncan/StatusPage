'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/app/api-client';
import { useSubmit } from '@/app/hooks/useSubmit';

interface Enrollment {
  secret: string;
  secret_formatted: string;
  otpauth_uri: string;
}

export function MfaPanel({
  enrolled,
  required,
  recoveryRemaining,
}: {
  enrolled: boolean;
  required: boolean;
  recoveryRemaining: number;
}) {
  const router = useRouter();
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [password, setPassword] = useState('');
  const [disableCode, setDisableCode] = useState('');

  const start = useSubmit('Could not start enrolment.');
  const activate = useSubmit('Could not activate two-factor authentication.');
  const disable = useSubmit('Could not remove two-factor authentication.');

  const onStart = start.submit(async () => {
    setEnrollment(await apiFetch<Enrollment>('/api/auth/mfa/enroll', { method: 'POST' }));
  });

  const onActivate = activate.submit(async () => {
    const result = await apiFetch<{ recovery_codes: string[] }>('/api/auth/mfa/activate', {
      method: 'POST',
      body: JSON.stringify({ code: code.trim() }),
    });
    setRecoveryCodes(result.recovery_codes);
    setEnrollment(null);
    setCode('');
    router.refresh();
  });

  const onDisable = disable.submit(async () => {
    await apiFetch('/api/auth/mfa/disable', {
      method: 'POST',
      body: JSON.stringify({ password, code: disableCode.trim() }),
    });
    setPassword('');
    setDisableCode('');
    router.refresh();
  });

  if (recoveryCodes) {
    return (
      <div className="stack">
        <div className="notice success">
          Two-factor authentication is on. Save these recovery codes now -- each works once, and they are the only
          way in if you lose the device.
        </div>
        <code className="token">{recoveryCodes.join('\n')}</code>
        <div>
          <button type="button" onClick={() => setRecoveryCodes(null)}>
            I have saved them
          </button>
        </div>
      </div>
    );
  }

  if (enrolled) {
    return (
      <div className="stack">
        <div className="notice success">
          Two-factor authentication is on. {recoveryRemaining} recovery code(s) remaining.
        </div>
        {recoveryRemaining === 0 ? (
          <div className="notice error">
            No recovery codes left. If you lose the device you will need another owner to reset the account.
          </div>
        ) : null}

        {required ? (
          <p className="small muted">
            This deployment requires every operator to hold a second factor, so it cannot be removed here.
          </p>
        ) : (
          <form onSubmit={onDisable} className="stack">
            <p className="small muted">
              Removing it needs your password and a current code -- a signed-in browser alone is not enough.
            </p>
            <div className="row">
              <div className="grow">
                <label htmlFor="dp">Password</label>
                <input id="dp" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </div>
              <div className="grow">
                <label htmlFor="dc">Code or recovery code</label>
                <input id="dc" type="text" value={disableCode} onChange={(e) => setDisableCode(e.target.value)} />
              </div>
            </div>
            <div>
              <button type="submit" className="danger" disabled={disable.pending || !password || !disableCode}>
                {disable.pending ? 'Removing...' : 'Remove two-factor authentication'}
              </button>
            </div>
            {disable.error ? <div className="notice error">{disable.error}</div> : null}
          </form>
        )}
      </div>
    );
  }

  if (enrollment) {
    return (
      <form onSubmit={onActivate} className="stack">
        <p className="small muted">
          Add this to your authenticator, then enter the code it shows. Nothing changes about how you sign in until
          you do -- so a scan that did not save cannot lock you out.
        </p>
        <div>
          <label>Setup key (manual entry)</label>
          <code className="token">{enrollment.secret_formatted}</code>
        </div>
        <div>
          <label>Provisioning URI</label>
          <code className="token">{enrollment.otpauth_uri}</code>
        </div>
        <div>
          <label htmlFor="ac">Code from your authenticator</label>
          <input id="ac" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={code} onChange={(e) => setCode(e.target.value)} />
        </div>
        <div className="row">
          <button type="submit" disabled={activate.pending || code.trim() === ''}>
            {activate.pending ? 'Verifying...' : 'Turn on two-factor authentication'}
          </button>
          <button type="button" className="secondary" onClick={() => setEnrollment(null)}>
            Cancel
          </button>
        </div>
        {activate.error ? <div className="notice error">{activate.error}</div> : null}
      </form>
    );
  }

  return (
    <form onSubmit={onStart} className="stack">
      {required ? (
        <div className="notice error">This deployment requires a second factor. Enrol one to continue working.</div>
      ) : (
        <p className="muted">
          Not enabled. A password alone is one leaked credential away from an outage announcement in your name.
        </p>
      )}
      <div>
        <button type="submit" disabled={start.pending}>
          {start.pending ? 'Starting...' : 'Set up two-factor authentication'}
        </button>
      </div>
      {start.error ? <div className="notice error">{start.error}</div> : null}
    </form>
  );
}
