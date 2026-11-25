import { Link } from 'react-router-dom';
import StatusBadge from './StatusBadge.jsx';
import SeatMeter from './SeatMeter.jsx';
import { formatRange } from '../utils/format.js';

/** One event in a result grid. All text is rendered through React (escaped). */
export default function EventCard({ event }) {
  return (
    <Link to={`/events/${event.id}`} className="event-card">
      <div className={`event-cover cat-${event.category}`}>
        <span className="cover-title">{event.category}</span>
        {event.status !== 'published' && <StatusBadge status={event.status} />}
      </div>
      <div className="event-body">
        <h3>{event.title}</h3>
        <div className="event-meta">
          <span>📅 {formatRange(event.startAt, event.endAt)}</span>
          <span>
            📍 {event.venue ? `${event.venue.name}, ${event.venue.city}` : 'Venue to be announced'}
          </span>
        </div>
        <div style={{ marginTop: 'auto' }}>
          <SeatMeter capacity={event.capacity} seatsTaken={event.seatsTaken} />
        </div>
      </div>
    </Link>
  );
}
