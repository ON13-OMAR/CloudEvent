// The attendee's tickets and waitlist places.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { cancelRegistration, listMyRegistrations } from '../../api/registrationsApi';
import { ActionMessage, LoadMessage } from '../../components/Messages';
import Pagination from '../../components/Pagination';
import Select from '../../components/Select';
import useAction from '../../hooks/useAction';
import useFetch from '../../hooks/useFetch';
import { REGISTRATION_STATUSES } from '../../utils/constants';
import { formatDate } from '../../utils/format';
import { removeEmpty } from '../../utils/helpers';

export default function MyRegistrationsPage() {
  const [filters, setFilters] = useState({ status: '', page: 1 });
  const request = useFetch(() => listMyRegistrations(removeEmpty(filters)), [filters]);
  const action = useAction();

  function handleCancel(registration) {
    if (window.confirm('Cancel this registration?')) {
      action.run(() => cancelRegistration(registration._id), request.reload);
    }
  }

  return (
    <>
      <h1>My registrations</h1>
      <div className="filters box">
        <Select
          label="Status"
          anyLabel="All"
          options={REGISTRATION_STATUSES}
          value={filters.status}
          onChange={(e) => setFilters({ status: e.target.value, page: 1 })}
        />
      </div>

      <LoadMessage request={request} />
      <ActionMessage action={action} />
      {request.data?.length === 0 && (
        <p>
          Nothing here yet. <Link to="/events">Find an event</Link>.
        </p>
      )}
      {request.data?.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Date</th>
                <th>Venue</th>
                <th>Status</th>
                <th>Ticket code</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {request.data.map((r) => (
                <tr key={r._id}>
                  <td>
                    {r.event ? (
                      <Link to={`/events/${r.eventId}`}>{r.event.title}</Link>
                    ) : (
                      'Event removed'
                    )}
                  </td>
                  <td>{formatDate(r.event?.date)}</td>
                  <td>{r.event?.venue?.name || '-'}</td>
                  <td>
                    {r.status}
                    {r.status === 'waiting' && ` (position ${r.waitlistPosition})`}
                    {r.event?.status === 'cancelled' && ' - event cancelled'}
                  </td>
                  <td>{r.status === 'cancelled' ? '-' : r.ticketCode || '-'}</td>
                  <td>
                    {['confirmed', 'waiting'].includes(r.status) && (
                      <button
                        type="button"
                        className="danger"
                        disabled={action.busy}
                        onClick={() => handleCancel(r)}
                      >
                        Cancel
                      </button>
                    )}
                    {r.status === 'checked-in' && (
                      <Link to={`/events/${r.eventId}`}>Give feedback</Link>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pagination
        pagination={request.pagination}
        onChange={(page) => setFilters({ ...filters, page })}
      />
    </>
  );
}
