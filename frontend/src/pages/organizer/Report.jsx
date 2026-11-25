import { Link, useParams } from 'react-router-dom';
import { notificationsApi, registrationsApi } from '../../api/services.js';
import { useFetch } from '../../hooks/useFetch.js';
import { percent } from '../../utils/format.js';
import Spinner from '../../components/Spinner.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';
import { useToast } from '../../components/Toast.jsx';

const STATUS_LABEL = {
  confirmed: 'Confirmed',
  checked_in: 'Checked in',
  waitlisted: 'Waiting list',
  cancelled: 'Cancelled',
};

/** Horizontal bars: width relative to the largest value. */
function Bars({ rows, empty }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (rows.length === 0) return <p className="muted">{empty}</p>;
  return (
    <div className="bars">
      {rows.map((r) => (
        <div className="bar-row" key={r.label}>
          <span>{r.label}</span>
          <div className="bar" aria-hidden="true">
            <span style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
          <strong>{r.value}</strong>
        </div>
      ))}
    </div>
  );
}

export default function Report() {
  const { id } = useParams();
  const toast = useToast();
  const { data: r, loading, error, reload } = useFetch(() => notificationsApi.report(id), [id]);
  const feedback = useFetch(() => registrationsApi.feedback(id, { pageSize: 5 }), [id]);

  const downloadCsv = async () => {
    try {
      const blob = await notificationsApi.reportCsv(id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendees-${id}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(err.message);
    }
  };

  if (loading) return <Spinner />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  return (
    <>
      <PageHeader title="Event report" subtitle={r.event.title}>
        <Link className="btn secondary" to="/organizer">
          ← My events
        </Link>
        <button className="btn" onClick={downloadCsv}>
          Download attendees (CSV)
        </button>
      </PageHeader>

      <div className="grid cols-4" style={{ marginBottom: 24 }}>
        <div className="stat">
          <div className="value">{percent(r.fillRate)}</div>
          <div className="label">
            Fill rate ({r.event.seatsTaken}/{r.event.capacity})
          </div>
        </div>
        <div className="stat">
          <div className="value">{percent(r.checkInRate)}</div>
          <div className="label">Check-in rate</div>
        </div>
        <div className="stat">
          <div className="value">{r.waitingListLength}</div>
          <div className="label">On waiting list</div>
        </div>
        <div className="stat">
          <div className="value">{r.averageRating ?? '—'}</div>
          <div className="label">Average rating ({r.feedbackCount} reviews)</div>
        </div>
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3>Registrations by status</h3>
          <Bars
            rows={Object.entries(r.registrationsByStatus).map(([k, v]) => ({
              label: STATUS_LABEL[k] || k,
              value: v,
            }))}
            empty="No registrations yet."
          />
        </div>
        <div className="card">
          <h3>Registrations per day</h3>
          <Bars
            rows={r.registrationsPerDay.map((d) => ({ label: d.date, value: d.count }))}
            empty="No registrations yet."
          />
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Latest feedback</h3>
        {feedback.loading && <Spinner />}
        {feedback.data && feedback.data.items.length === 0 && (
          <p className="muted">No feedback yet. It opens when the event is over.</p>
        )}
        {feedback.data?.items.map((f) => (
          <div key={f.id} style={{ borderTop: '1px solid var(--line)', padding: '8px 0' }}>
            <strong>{'★'.repeat(f.rating)}</strong>
            <span className="muted"> · {f.userName}</span>
            {f.comment && <div>{f.comment}</div>}
          </div>
        ))}
      </div>
    </>
  );
}
