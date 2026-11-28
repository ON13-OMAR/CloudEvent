// What an attendee can do on the event page: register, cancel, or give feedback.
import { cancelRegistration, listMyRegistrations, register } from '../../api/registrationsApi';
import useAction from '../../hooks/useAction';
import useFetch from '../../hooks/useFetch';
import { ActionMessage, LoadMessage } from '../Messages';
import FeedbackForm from './FeedbackForm';

export default function RegistrationBox({ event, onChange }) {
  const request = useFetch(() => listMyRegistrations({ limit: 100 }), [event._id]);
  const action = useAction();

  // This user's registration for this event, ignoring a cancelled one.
  const mine = request.data?.find(
    (r) => r.eventId === event._id && r.status !== 'cancelled'
  );

  // Reload both the registration and the free seat count.
  function refresh() {
    request.reload();
    onChange();
  }

  return (
    <section className="box">
      <h2>Your registration</h2>
      <LoadMessage request={request} />

      {request.data && !mine && event.status === 'published' && (
        <button
          type="button"
          disabled={action.busy}
          onClick={() => action.run(() => register(event._id), refresh)}
        >
          {event.seatsLeft > 0 ? 'Register' : 'Join the waitlist'}
        </button>
      )}
      {request.data && !mine && event.status !== 'published' && (
        <p>Registration is closed for this event.</p>
      )}

      {mine?.status === 'confirmed' && (
        <p>
          Your seat is confirmed. Ticket code: <strong>{mine.ticketCode}</strong>
        </p>
      )}
      {mine?.status === 'waiting' && (
        <p>You are on the waitlist at position {mine.waitlistPosition}.</p>
      )}
      {mine?.status === 'checked-in' && <p>You were checked in. Thank you for coming.</p>}

      {(mine?.status === 'confirmed' || mine?.status === 'waiting') && (
        <button
          type="button"
          className="danger"
          disabled={action.busy}
          onClick={() => {
            if (window.confirm('Cancel your registration?')) {
              action.run(() => cancelRegistration(mine._id), refresh);
            }
          }}
        >
          Cancel registration
        </button>
      )}

      <ActionMessage action={action} />

      {mine?.status === 'checked-in' && <FeedbackForm eventId={event._id} />}
    </section>
  );
}
