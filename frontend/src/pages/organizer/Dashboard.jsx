import { useState } from 'react';
import { Link } from 'react-router-dom';
import { eventsApi } from '../../api/services.js';
import { useFetch } from '../../hooks/useFetch.js';
import { formatRange } from '../../utils/format.js';
import StatusBadge from '../../components/StatusBadge.jsx';
import Pagination from '../../components/Pagination.jsx';
import Modal from '../../components/Modal.jsx';
import Spinner from '../../components/Spinner.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';
import { useToast } from '../../components/Toast.jsx';

const ACTIONS = {
  publish: {
    label: 'Publish',
    status: 'published',
    body: 'Attendees will be able to find and register for this event. A reminder is scheduled 24 h before the start.',
  },
  cancel: {
    label: 'Cancel event',
    status: 'cancelled',
    danger: true,
    body: 'Registered attendees are notified by e-mail and nobody can register any more. This cannot be undone.',
  },
  complete: {
    label: 'Mark completed',
    status: 'completed',
    body: 'Closes the event. Attendees who checked in can then leave feedback.',
  },
  delete: { label: 'Delete draft', danger: true, body: 'The draft is removed permanently.' },
};

/** The organizer's own events with their lifecycle actions (publish / cancel / complete / delete). */
export default function Dashboard() {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch(
    () => eventsApi.mine({ page, pageSize: 10, sort: '-startAt' }),
    [page],
  );
  const [pending, setPending] = useState(null); // { event, action }
  const [actionError, setActionError] = useState(null);

  const run = async () => {
    const { event, action } = pending;
    setActionError(null);
    try {
      if (action === 'delete') await eventsApi.remove(event.id);
      else await eventsApi.setStatus(event.id, ACTIONS[action].status);
      toast.ok(`${event.title}: ${ACTIONS[action].label.toLowerCase()} done`);
      reload();
    } catch (err) {
      setActionError(err);
    } finally {
      setPending(null);
    }
  };

  const buttons = (e) => {
    const ended = new Date(e.endAt) < new Date();
    if (e.status === 'draft') return ['publish', 'cancel', 'delete'];
    if (e.status === 'published') return ended ? ['complete', 'cancel'] : ['cancel'];
    return [];
  };

  return (
    <>
      <PageHeader title="My events" subtitle="Create, publish and run your events.">
        <Link className="btn accent" to="/organizer/events/new">
          + New event
        </Link>
      </PageHeader>
      <ErrorState error={actionError} />
      {loading && <Spinner />}
      <ErrorState error={error} onRetry={reload} />
      {data && data.items.length === 0 && (
        <EmptyState icon="🗓️" title="You have not created any events yet">
          <Link to="/organizer/venues">Add a venue</Link>, then{' '}
          <Link to="/organizer/events/new">create your first event</Link>.
        </EmptyState>
      )}
      {data && data.items.length > 0 && (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Event</th>
                  <th>When</th>
                  <th>Seats</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <Link to={`/events/${e.id}`}>
                        <strong>{e.title}</strong>
                      </Link>
                      <div className="small muted">{e.venue?.name}</div>
                    </td>
                    <td className="small">{formatRange(e.startAt, e.endAt)}</td>
                    <td>
                      {e.seatsTaken}/{e.capacity}
                    </td>
                    <td>
                      <StatusBadge status={e.status} />
                    </td>
                    <td className="actions">
                      {['draft', 'published'].includes(e.status) && (
                        <Link className="btn small secondary" to={`/organizer/events/${e.id}/edit`}>
                          Edit
                        </Link>
                      )}
                      <Link
                        className="btn small secondary"
                        to={`/organizer/events/${e.id}/attendees`}
                      >
                        Attendees
                      </Link>
                      <Link className="btn small secondary" to={`/organizer/events/${e.id}/report`}>
                        Report
                      </Link>
                      {e.status === 'published' && (
                        <Link
                          className="btn small secondary"
                          to={`/organizer/events/${e.id}/announce`}
                        >
                          Announce
                        </Link>
                      )}
                      {buttons(e).map((a) => (
                        <button
                          key={a}
                          className={`btn small ${ACTIONS[a].danger ? 'danger' : ''}`}
                          onClick={() => setPending({ event: e, action: a })}
                        >
                          {ACTIONS[a].label}
                        </button>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {data && (
        <Pagination
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          onChange={setPage}
        />
      )}

      {pending && (
        <Modal
          title={`${ACTIONS[pending.action].label}: ${pending.event.title}?`}
          onClose={() => setPending(null)}
          actions={
            <>
              <button className="btn secondary" onClick={() => setPending(null)}>
                Back
              </button>
              <button
                className={`btn ${ACTIONS[pending.action].danger ? 'danger' : ''}`}
                onClick={run}
              >
                Confirm
              </button>
            </>
          }
        >
          <p>{ACTIONS[pending.action].body}</p>
        </Modal>
      )}
    </>
  );
}
