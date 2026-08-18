import { listApiKeys } from '@/lib/auth/apikey';
import { currentUser } from '@/lib/auth/session';
import { ROLE_SCOPES, SCOPE_DESCRIPTIONS } from '@/lib/auth/scopes';
import { KeyManager } from './KeyManager';
import { formatDate } from '../../../components/IncidentCard';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function KeysPage() {
  const user = await currentUser();
  const keys = await listApiKeys();
  const available = user ? ROLE_SCOPES[user.role] : [];

  return (
    <>
      <section className="card">
        <header>Issue an API key</header>
        <div className="body">
          <KeyManager
            availableScopes={available.map((scope) => ({ scope, description: SCOPE_DESCRIPTIONS[scope] }))}
          />
        </div>
      </section>

      <section className="card">
        <header>Existing keys</header>
        {keys.length === 0 ? (
          <div className="body muted">No keys issued.</div>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Prefix</th>
                <th>Scopes</th>
                <th>Last used</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {keys.map((key) => (
                <tr key={key.id}>
                  <td>{key.name}</td>
                  <td>
                    <code>spk_{key.prefix}_...</code>
                  </td>
                  <td className="small">{key.scopes.join(', ')}</td>
                  <td className="small muted">{key.last_used_at ? formatDate(key.last_used_at) : 'never'}</td>
                  <td className="small">
                    {key.revoked_at
                      ? 'revoked'
                      : key.expires_at && key.expires_at.getTime() < Date.now()
                        ? 'expired'
                        : 'active'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </>
  );
}
