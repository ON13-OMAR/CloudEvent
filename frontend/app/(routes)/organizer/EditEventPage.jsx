import { useNavigate, useParams } from 'react-router-dom';
import { getEvent, updateEvent } from '../../api/eventsApi';
import EventForm from '../../components/EventForm';
import { LoadMessage } from '../../components/Messages';
import useAction from '../../hooks/useAction';
import useFetch from '../../hooks/useFetch';

export default function EditEventPage() {
  const { eventId } = useParams();
  const request = useFetch(() => getEvent(eventId), [eventId]);
  const action = useAction();
  const navigate = useNavigate();
  const event = request.data;

  if (!event) return <LoadMessage request={request} />;

  function handleSubmit(data) {
    action.run(
      () => updateEvent(eventId, data),
      () => navigate(`/organizer/events/${eventId}`)
    );
  }

  // Only the fields the form edits.
  const initial = {
    title: event.title,
    description: event.description,
    category: event.category,
    date: event.date,
    startTime: event.startTime,
    endTime: event.endTime,
    venueId: event.venueId,
    capacity: event.capacity,
  };

  return (
    <>
      <h1>Edit event</h1>
      <EventForm
        initial={initial}
        submitLabel="Save changes"
        action={action}
        onSubmit={handleSubmit}
      />
    </>
  );
}
