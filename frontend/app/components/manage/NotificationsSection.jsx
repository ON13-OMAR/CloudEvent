// Log of the emails sent (or failed) for this event.
import { useState } from 'react';
import { listNotifications } from '../../api/notificationsApi';
import useFetch from '../../hooks/useFetch';
import { NOTIFICATION_STATUSES, NOTIFICATION_TYPES } from '../../utils/constants';
import { formatDateTime, readable } from '../../utils/format';
import { removeEmpty } from '../../utils/helpers';
import { LoadMessage } from '../Messages';
import Pagination from '../Pagination';
import Select from '../Select';

export default function NotificationsSection({ eventId, refreshKey }) {
  const [filters, setFilters] = useState({ type: '', status: '', page: 1 });
  const request = useFetch(
    () => listNotifications(eventId, removeEmpty(filters)),
    [eventId, filters, refreshKey]
  );

  const setFilter = (name) => (e) =>
    setFilters({ ...filters, [name]: e.target.value, page: 1 });

  return (
    <section className="box">
      <h2>Email log</h2>
      <div className="filters">
        <Select
          label="Type"
          anyLabel="All"
          options={NOTIFICATION_TYPES}
          value={filters.type}
          onChange={setFilter('type')}
        />
        <Select
          label="Status"
          anyLabel="All"
          options={NOTIFICATION_STATUSES}
          value={filters.status}
          onChange={setFilter('status')}
        />
      </div>

      <LoadMessage request={request} />
      {request.data?.length === 0 && <p>No emails found.</p>}
      {request.data?.length > 0 && (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>To</th>
                <th>Type</th>
                <th>Subject</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {request.data.map((n) => (
                <tr key={n._id}>
                  <td>{formatDateTime(n.createdAt)}</td>
                  <td>{n.user?.email}</td>
                  <td>{readable(n.type)}</td>
                  <td>{n.subject}</td>
                  <td>
                    {n.status}
                    {n.error && ` (${n.error})`}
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
