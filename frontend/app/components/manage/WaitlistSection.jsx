// People waiting for a seat, in order.
import { getWaitlist } from '../../api/registrationsApi';
import useFetch from '../../hooks/useFetch';
import { LoadMessage } from '../Messages';

export default function WaitlistSection({ eventId, refreshKey }) {
  const request = useFetch(() => getWaitlist(eventId), [eventId, refreshKey]);

  return (
    <section className="box">
      <h2>Waitlist</h2>
      <LoadMessage request={request} />
      {request.data?.length === 0 && <p>Nobody is waiting.</p>}
      {request.data?.length > 0 && (
        <ol>
          {request.data.map((r) => (
            <li key={r._id}>
              {r.user?.name} ({r.user?.email})
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
