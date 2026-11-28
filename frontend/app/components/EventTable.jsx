// A list of events. "linkTo" decides which page a title opens.
import { Link } from 'react-router-dom';
import { formatDate } from '../utils/format';

export default function EventTable({ events, linkTo }) {
  if (events.length === 0) return <p>No events found.</p>;

  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Title</th>
            <th>Date</th>
            <th>Time</th>
            <th>City</th>
            <th>Category</th>
            <th>Seats left</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={event._id}>
              <td>
                <Link to={linkTo(event)}>{event.title}</Link>
              </td>
              <td>{formatDate(event.date)}</td>
              <td>
                {event.startTime} - {event.endTime}
              </td>
              <td>{event.city}</td>
              <td>{event.category}</td>
              <td>
                {event.seatsLeft} of {event.capacity}
              </td>
              <td>{event.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
