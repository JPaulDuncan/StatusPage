import { getPage } from '@/lib/repo/page';
import { countSubscribers, listSubscribers } from '@/lib/repo/subscribers';
import { serializeSubscriber } from '@/lib/http/serialize';
import { formatDate } from '../../../components/IncidentCard';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export default async function SubscribersPage() {
  const page = await getPage();
  const [subscribers, total] = await Promise.all([listSubscribers(page.id, 100, 0), countSubscribers(page.id)]);

  return (
    <section className="card">
      <header>Subscribers ({total})</header>
      <div className="body small muted">
        Contact details are masked here and in the API. Managing a subscription is done by id; the full address is only
        used by the mailer.
      </div>
      <table>
        <thead>
          <tr>
            <th>Endpoint</th>
            <th>Kind</th>
            <th>Confirmed</th>
            <th>Added</th>
          </tr>
        </thead>
        <tbody>
          {subscribers.map((subscriber) => {
            const view = serializeSubscriber(subscriber);
            return (
              <tr key={view.id}>
                <td className="small">{view.endpoint}</td>
                <td className="small">{view.kind}</td>
                <td className="small">{view.confirmed ? 'yes' : 'pending'}</td>
                <td className="small muted">{formatDate(subscriber.created_at)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
