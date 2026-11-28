// One event: details, map, weather and the attendee's registration.
import { Link, useParams } from 'react-router-dom';
import { getEvent } from '../../api/eventsApi';
import RegistrationBox from '../../components/event/RegistrationBox';
import VenueMap from '../../components/event/VenueMap';
import Weather from '../../components/event/Weather';
import { LoadMessage } from '../../components/Messages';
import useAuth from '../../hooks/useAuth';
import useFetch from '../../hooks/useFetch';
import { formatDate } from '../../utils/format';
import { canManage, isAttendee } from '../../utils/roles';

export default function EventDetailsPage() {
  const { eventId } = useParams();
  const { user } = useAuth();
  const request = useFetch(() => getEvent(eventId), [eventId]);
  const event = request.data;

  if (!event) return <LoadMessage request={request} />;

  return (
    <>
      <h1>{event.title}</h1>
      {event.bannerUrl && (
        <img
          className="banner"
          src={event.bannerUrl}
          alt=""
          // Hide the picture if the file storage cannot deliver it.
          onError={(e) => (e.target.style.display = 'none')}
        />
      )}

      <section className="box">
        <p>
          {formatDate(event.date)}, {event.startTime} - {event.endTime}
        </p>
        <p>
          Category: {event.category} | Status: {event.status}
        </p>
        <p>
          Seats left: {event.seatsLeft} of {event.capacity}
        </p>
        <p>{event.description || 'No description.'}</p>
        {canManage(user, event) && (
          <Link to={`/organizer/events/${event._id}`}>Manage this event</Link>
        )}
      </section>

      {isAttendee(user) && <RegistrationBox event={event} onChange={request.reload} />}
      <VenueMap venue={event.venue} />
      <Weather eventId={event._id} date={event.date} />
    </>
  );
}
