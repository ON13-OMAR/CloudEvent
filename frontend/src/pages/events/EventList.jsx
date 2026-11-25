import { useState } from 'react';
import { eventsApi } from '../../api/services.js';
import { useAuth } from '../../auth/useAuth.js';
import { useDebounced, useFetch } from '../../hooks/useFetch.js';
import EventCard from '../../components/EventCard.jsx';
import Filters, { EMPTY_FILTERS, toQuery } from '../../components/Filters.jsx';
import Pagination from '../../components/Pagination.jsx';
import Spinner from '../../components/Spinner.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';

/** Home page: searchable, filterable, paginated list of events the caller is allowed to see. */
export default function EventList({ adminView = false }) {
  const { user } = useAuth();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const debounced = useDebounced(filters, 300);
  const { data, loading, error, reload } = useFetch(
    () => eventsApi.list(toQuery(debounced)),
    [JSON.stringify(debounced)],
  );

  return (
    <>
      <PageHeader
        title={adminView ? 'All events' : 'Upcoming events'}
        subtitle={
          adminView
            ? 'Every event on the platform, any status.'
            : `Welcome back, ${user.name}. Find something to join.`
        }
      />
      <Filters
        values={filters}
        onChange={setFilters}
        showStatus={adminView || user.role !== 'attendee'}
      />
      <div style={{ marginTop: 24 }}>
        {loading && <Spinner />}
        <ErrorState error={error} onRetry={reload} />
        {data && data.items.length === 0 && (
          <EmptyState icon="🔍" title="No events match your filters">
            Try a different search or clear a filter.
          </EmptyState>
        )}
        {data && data.items.length > 0 && (
          <>
            <div className="grid cols-3">
              {data.items.map((e) => (
                <EventCard key={e.id} event={e} />
              ))}
            </div>
            <Pagination
              page={data.page}
              pageSize={data.pageSize}
              total={data.total}
              onChange={(page) => setFilters({ ...filters, page })}
            />
          </>
        )}
      </div>
    </>
  );
}
