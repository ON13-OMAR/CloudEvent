import { Link } from 'react-router-dom';
import { adminApi } from '../../api/services.js';
import { useFetch } from '../../hooks/useFetch.js';
import { percent } from '../../utils/format.js';
import StatusBadge from '../../components/StatusBadge.jsx';
import Spinner from '../../components/Spinner.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';

const sum = (o = {}) => Object.values(o).reduce((a, b) => a + b, 0);

function Counts({ data = {} }) {
  const entries = Object.entries(data);
  if (entries.length === 0) return <p className="muted">Nothing yet.</p>;
  return (
    <div className="bars">
      {entries.map(([k, v]) => (
        <div className="bar-row" key={k}>
          <StatusBadge status={k} />
          <div className="bar" aria-hidden="true">
            <span style={{ width: `${(v / Math.max(...Object.values(data))) * 100}%` }} />
          </div>
          <strong>{v}</strong>
        </div>
      ))}
    </div>
  );
}

/** Platform statistics + security signals of the last 24 hours (from the DynamoDB audit log). */
export default function Stats() {
  const { data: s, loading, error, reload } = useFetch(() => adminApi.stats(), []);
  if (loading) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  return (
    <>
      <PageHeader
        title="Platform statistics"
        subtitle="Live numbers from the databases and the audit log."
      >
        <button className="btn secondary" onClick={reload}>
          Refresh
        </button>
      </PageHeader>
      <div className="grid cols-4" style={{ marginBottom: 24 }}>
        <div className="stat">
          <div className="value">{sum(s.usersByRole)}</div>
          <div className="label">Users</div>
        </div>
        <div className="stat">
          <div className="value">{sum(s.eventsByStatus)}</div>
          <div className="label">Events</div>
        </div>
        <div className="stat">
          <div className="value">{s.registrations.total}</div>
          <div className="label">Registrations</div>
        </div>
        <div className="stat">
          <div className="value">{percent(s.averageFillRate)}</div>
          <div className="label">Average fill rate</div>
        </div>
        <div className={`stat ${s.last24h.failedLogins > 0 ? 'alert-stat' : ''}`}>
          <div className="value">{s.last24h.failedLogins}</div>
          <div className="label">Failed logins (24 h)</div>
        </div>
        <div className={`stat ${s.last24h.forbiddenResponses > 0 ? 'alert-stat' : ''}`}>
          <div className="value">{s.last24h.forbiddenResponses}</div>
          <div className="label">Forbidden requests (24 h)</div>
        </div>
      </div>

      <div className="grid cols-3">
        <div className="card">
          <h3>Users by role</h3>
          <Counts data={s.usersByRole} />
        </div>
        <div className="card">
          <h3>Events by status</h3>
          <Counts data={s.eventsByStatus} />
        </div>
        <div className="card">
          <h3>Registrations by status</h3>
          <Counts data={s.registrations.byStatus} />
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Top events by bookings</h3>
        {s.topEvents.length === 0 && <p className="muted">No events yet.</p>}
        <div className="table-wrap">
          <table>
            <tbody>
              {s.topEvents.map((e) => (
                <tr key={e.id}>
                  <td>
                    <Link to={`/events/${e.id}`}>{e.title}</Link>
                  </td>
                  <td>
                    {e.seatsTaken}/{e.capacity}
                  </td>
                  <td>
                    <StatusBadge status={e.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
