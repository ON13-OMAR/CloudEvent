// Everyone registered for the event, with search, check-in and cancel.
import { useState } from 'react';
import { cancelRegistration, checkIn, listEventRegistrations } from '../../api/registrationsApi';
import useAction from '../../hooks/useAction';
import useAuth from '../../hooks/useAuth';
import useFetch from '../../hooks/useFetch';
import { REGISTRATION_STATUSES } from '../../utils/constants';
import { removeEmpty } from '../../utils/helpers';
import { isAdmin } from '../../utils/roles';
import { ActionMessage, LoadMessage } from '../Messages';
import Pagination from '../Pagination';
import Select from '../Select';

export default function RegistrationsSection({ eventId, refreshKey, onChange }) {
  const { user } = useAuth();
  const action = useAction();
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ q: '', status: '', page: 1 });

  const request = useFetch(
    () => listEventRegistrations(eventId, removeEmpty(filters)),
    [eventId, filters, refreshKey]
  );

  function handleSearch(e) {
    e.preventDefault();
    setFilters({ ...filters, q: search, page: 1 });
  }

  function handleCancel(registration) {
    if (window.confirm(`Cancel the registration of ${registration.user?.name}?`)) {
      action.run(() => cancelRegistration(registration._id), onChange);
    }
  }

  return (
    <section className="box">
      <h2>Registrations</h2>
      <form className="filters" onSubmit={handleSearch}>
        <label>
          Name or email
          <input value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <Select
          label="Status"
          anyLabel="All"
          options={REGISTRATION_STATUSES}
          value={filters.status}
          onChange={(e) => setFilters({ ...filters, status: e.target.value, page: 1 })}
        />
        <button type="submit">Search</button>
      </form>

      <LoadMessage request={request} />
      <ActionMessage action={action} />
      {request.data?.length === 0 && <p>No registrations found.</p>}
      {request.data?.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Status</th>
                <th>Ticket code</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {request.data.map((r) => (
                <tr key={r._id}>
                  <td>{r.user?.name}</td>
                  <td>{r.user?.email}</td>
                  <td>{r.status}</td>
                  <td>{r.ticketCode || '-'}</td>
                  <td className="button-row">
                    {r.status === 'confirmed' && (
                      <button
                        type="button"
                        disabled={action.busy}
                        onClick={() => action.run(() => checkIn(r._id), onChange)}
                      >
                        Check in
                      </button>
                    )}
                    {/* Only admins may cancel someone else's registration. */}
                    {isAdmin(user) && ['confirmed', 'waiting'].includes(r.status) && (
                      <button
                        type="button"
                        className="danger"
                        disabled={action.busy}
                        onClick={() => handleCancel(r)}
                      >
                        Cancel
                      </button>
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
    </section>
  );
}
