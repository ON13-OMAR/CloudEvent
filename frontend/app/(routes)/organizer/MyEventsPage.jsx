// The events an organizer manages. Admins can also list everyone's events.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { listEvents } from '../../api/eventsApi';
import EventTable from '../../components/EventTable';
import { LoadMessage } from '../../components/Messages';
import Pagination from '../../components/Pagination';
import Select from '../../components/Select';
import useAuth from '../../hooks/useAuth';
import useFetch from '../../hooks/useFetch';
import { EVENT_STATUSES } from '../../utils/constants';
import { removeEmpty } from '../../utils/helpers';
import { isAdmin } from '../../utils/roles';

export default function MyEventsPage() {
  const { user } = useAuth();
  const [filters, setFilters] = useState({ mine: true, status: '', page: 1 });
  const request = useFetch(() => listEvents(removeEmpty(filters)), [filters]);

  return (
    <>
      <h1>Manage events</h1>
      <p>
        <Link to="/organizer/events/new">Create a new event</Link>
      </p>

      <div className="filters box">
        {isAdmin(user) && (
          <label>
            Show
            <select
              value={filters.mine ? 'mine' : 'all'}
              onChange={(e) =>
                setFilters({ ...filters, mine: e.target.value === 'mine', page: 1 })
              }
            >
              <option value="mine">My events</option>
              <option value="all">All events</option>
            </select>
          </label>
        )}
        <Select
          label="Status"
          // For "all events" the server shows published ones unless a status is chosen.
          anyLabel={filters.mine ? 'All' : 'Published'}
          options={EVENT_STATUSES}
          value={filters.status}
          onChange={(e) => setFilters({ ...filters, status: e.target.value, page: 1 })}
        />
      </div>

      <LoadMessage request={request} />
      {request.data && (
        <EventTable
          events={request.data}
          linkTo={(event) => `/organizer/events/${event._id}`}
        />
      )}
      <Pagination
        pagination={request.pagination}
        onChange={(page) => setFilters({ ...filters, page })}
      />
    </>
  );
}
