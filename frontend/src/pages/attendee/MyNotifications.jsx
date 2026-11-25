import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { notificationsApi } from '../../api/services.js';
import { formatDateTime } from '../../utils/format.js';
import StatusBadge from '../../components/StatusBadge.jsx';
import Spinner from '../../components/Spinner.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';

const LABEL = {
  REGISTRATION_CONFIRMED: 'Registration confirmed',
  WAITLISTED: 'Waiting list',
  WAITLIST_PROMOTED: 'Seat granted',
  REGISTRATION_CANCELLED: 'Registration cancelled',
  EVENT_UPDATED: 'Event updated',
  EVENT_CANCELLED: 'Event cancelled',
  ANNOUNCEMENT: 'Announcement',
  REMINDER: 'Reminder',
};

/** E-mails sent to the signed-in user (history kept in DynamoDB), newest first. */
export default function MyNotifications() {
  const [items, setItems] = useState([]);
  const [next, setNext] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = async (token) => {
    setLoading(true);
    setError(null);
    try {
      const res = await notificationsApi.mine({ limit: 15, nextToken: token });
      setItems((cur) => (token ? [...cur, ...res.items] : res.items));
      setNext(res.nextToken);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <>
      <PageHeader title="Notifications" subtitle="A copy of every e-mail we sent you." />
      <ErrorState error={error} onRetry={() => load()} />
      {!loading && items.length === 0 && !error && (
        <EmptyState icon="🔔" title="No notifications yet">
          Register for an event and your confirmation shows up here.
        </EmptyState>
      )}
      <div className="stack">
        {items.map((n) => (
          <div className="card" key={n.id}>
            <div className="row spread">
              <strong>{n.subject}</strong>
              <StatusBadge status={n.status} />
            </div>
            <div className="small muted">
              {LABEL[n.type] || n.type} · {formatDateTime(n.createdAt)}
              {n.eventId && n.eventId !== 'n/a' && (
                <>
                  {' '}
                  · <Link to={`/events/${n.eventId}`}>event</Link>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      {loading && <Spinner />}
      {next && !loading && (
        <p style={{ textAlign: 'center', marginTop: 16 }}>
          <button className="btn secondary" onClick={() => load(next)}>
            Load more
          </button>
        </p>
      )}
    </>
  );
}
