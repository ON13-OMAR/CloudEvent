import { useNavigate } from 'react-router-dom';
import { createEvent } from '../../api/eventsApi';
import EventForm from '../../components/EventForm';
import useAction from '../../hooks/useAction';

export default function CreateEventPage() {
  const action = useAction();
  const navigate = useNavigate();

  function handleSubmit(data) {
    action.run(
      () => createEvent(data),
      (response) => navigate(`/organizer/events/${response.data._id}`)
    );
  }

  return (
    <>
      <h1>Create an event</h1>
      <p>New events are saved as drafts. Publish them when they are ready.</p>
      <EventForm submitLabel="Create draft" action={action} onSubmit={handleSubmit} />
    </>
  );
}
