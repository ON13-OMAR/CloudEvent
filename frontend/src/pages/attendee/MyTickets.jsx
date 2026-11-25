import { useState } from 'react';
import { Link } from 'react-router-dom';
import { registrationsApi } from '../../api/services.js';
import { useFetch } from '../../hooks/useFetch.js';
import { formatRange } from '../../utils/format.js';
import StatusBadge from '../../components/StatusBadge.jsx';
import QrCode from '../../components/QrCode.jsx';
import Pagination from '../../components/Pagination.jsx';
import Spinner from '../../components/Spinner.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';

const TABS = {
  upcoming: { label: 'Upcoming', params: { upcoming: 'true' } },
  past: { label: 'Past', params: { upcoming: 'false' } },
  cancelled: { label: 'Cancelled', params: { status: 'cancelled' } },
};

export function TicketCard({ reg }) {
  return (
    <div className={`ticket ${reg.status}`}>
      <div>
        <div className="row" style={{ marginBottom: 6 }}>
          <StatusBadge status={reg.status} />
          <span className="small muted">{formatRange(reg.eventStartAt, reg.eventEndAt)}</span>
        </div>
        <h3 style={{ margin: '0 0 8px' }}>
          <Link to={`/events/${reg.eventId}`}>{reg.eventTitle}</Link>
        </h3>
        {reg.ticketCode && <div className="ticket-code">{reg.ticketCode}</div>}
        {reg.status === 'waitlisted' && (
          <p style={{ margin: 0 }}>
            You are <strong>#{reg.waitlistPosition}</strong> on the waiting list.
          </p>
        )}
        <p style={{ margin: '8px 0 0' }}>
          <Link to={`/tickets/${reg.id}`}>Ticket details →</Link>
        </p>
      </div>
      {reg.ticketCode && <QrCode value={reg.ticketCode} />}
    </div>
  );
}

export default function MyTickets() {
  const [tab, setTab] = useState('upcoming');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch(
    () => registrationsApi.mine({ ...TABS[tab].params, page, pageSize: 10 }),
    [tab, page],
  );
  const items = data?.items.filter((r) => tab === 'cancelled' || r.status !== 'cancelled') || [];

  return (
    <>
      <PageHeader title="My tickets" subtitle="Show the code or QR at the entrance." />
      <div className="tabs" role="tablist">
        {Object.entries(TABS).map(([key, t]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={`tab ${tab === key ? 'active' : ''}`}
            onClick={() => {
              setTab(key);
              setPage(1);
            }}
          >
            {t.label}
          </button>
        ))}
      </div>
      {loading && <Spinner />}
      <ErrorState error={error} onRetry={reload} />
      {data && items.length === 0 && (
        <EmptyState icon="🎟️" title="Nothing here yet">
          <Link to="/">Browse events</Link> and register for one.
        </EmptyState>
      )}
      <div className="stack">
        {items.map((r) => (
          <TicketCard key={r.id} reg={r} />
        ))}
      </div>
      {data && (
        <Pagination
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          onChange={setPage}
        />
      )}
    </>
  );
}
