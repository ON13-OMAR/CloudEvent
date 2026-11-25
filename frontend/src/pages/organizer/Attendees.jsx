import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { eventsApi, registrationsApi } from '../../api/services.js';
import { useFetch } from '../../hooks/useFetch.js';
import { formatDateTime } from '../../utils/format.js';
import StatusBadge from '../../components/StatusBadge.jsx';
import Pagination from '../../components/Pagination.jsx';
import Spinner from '../../components/Spinner.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';
import { useToast } from '../../components/Toast.jsx';

const TABS = [
  ['', 'Everyone'],
  ['confirmed', 'Confirmed'],
  ['waitlisted', 'Waiting list'],
  ['checked_in', 'Checked in'],
  ['cancelled', 'Cancelled'],
];

/** Attendee list, waiting list and ticket check-in for one event. */
export default function Attendees() {
  const { id } = useParams();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [code, setCode] = useState('');
  const [checkError, setCheckError] = useState(null);
  const [busy, setBusy] = useState(false);
  const event = useFetch(() => eventsApi.get(id), [id]);
  const list = useFetch(
    () => registrationsApi.forEvent(id, { status, page, pageSize: 15 }),
    [id, status, page],
  );

  const checkIn = async (ticketCode) => {
    setBusy(true);
    setCheckError(null);
    try {
      const reg = await registrationsApi.checkIn(ticketCode.trim());
      toast.ok(`Checked in: ${reg.userName}`);
      setCode('');
      list.reload();
    } catch (err) {
      setCheckError(err);
    } finally {
      setBusy(false);
    }
  };

  const counts = list.data?.counts || {};

  return (
    <>
      <PageHeader title="Attendees & check-in" subtitle={event.data?.title}>
        <Link className="btn secondary" to="/organizer">
          ← My events
        </Link>
        <Link className="btn secondary" to={`/organizer/events/${id}/report`}>
          Report
        </Link>
      </PageHeader>

      <form
        className="card"
        style={{ marginBottom: 24 }}
        onSubmit={(e) => {
          e.preventDefault();
          checkIn(code);
        }}
      >
        <h3>Check in a ticket</h3>
        <p className="small muted">
          Type or scan the code. Opens 2 hours before the start and closes when the event ends.
        </p>
        <ErrorState error={checkError} />
        <div className="row">
          <input
            aria-label="Ticket code"
            style={{ maxWidth: 260, fontFamily: 'monospace', textTransform: 'uppercase' }}
            placeholder="CE-XXXX-XXXX"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            maxLength={12}
          />
          <button className="btn" disabled={busy || code.trim().length < 12}>
            Check in
          </button>
        </div>
      </form>

      <div className="grid cols-4" style={{ marginBottom: 24 }}>
        {[
          ['confirmed', 'Confirmed'],
          ['checked_in', 'Checked in'],
          ['waitlisted', 'On waiting list'],
          ['cancelled', 'Cancelled'],
        ].map(([k, label]) => (
          <div className="stat" key={k}>
            <div className="value">{counts[k] || 0}</div>
            <div className="label">{label}</div>
          </div>
        ))}
      </div>

      <div className="tabs" role="tablist">
        {TABS.map(([key, label]) => (
          <button
            key={key || 'all'}
            role="tab"
            aria-selected={status === key}
            className={`tab ${status === key ? 'active' : ''}`}
            onClick={() => {
              setStatus(key);
              setPage(1);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {list.loading && <Spinner />}
      <ErrorState error={list.error} onRetry={list.reload} />
      {list.data && list.data.items.length === 0 && (
        <EmptyState icon="👥" title="Nobody here yet" />
      )}
      {list.data && list.data.items.length > 0 && (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Attendee</th>
                  <th>Status</th>
                  <th>Ticket</th>
                  <th>Registered</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <strong>{r.userName}</strong>
                      <div className="small muted">{r.userEmail}</div>
                    </td>
                    <td>
                      <StatusBadge status={r.status} />
                      {r.status === 'waitlisted' && (
                        <span className="small muted"> #{r.waitlistPosition}</span>
                      )}
                    </td>
                    <td style={{ fontFamily: 'monospace' }}>{r.ticketCode || '—'}</td>
                    <td className="small">{formatDateTime(r.createdAt)}</td>
                    <td className="actions">
                      {r.status === 'confirmed' && (
                        <button
                          className="btn small"
                          disabled={busy}
                          onClick={() => checkIn(r.ticketCode)}
                        >
                          Check in
                        </button>
                      )}
                      {r.status === 'checked_in' && (
                        <span className="small muted">{formatDateTime(r.checkedInAt)}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {list.data && (
        <Pagination
          page={list.data.page}
          pageSize={list.data.pageSize}
          total={list.data.total}
          onChange={setPage}
        />
      )}
    </>
  );
}
