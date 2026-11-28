// Ratings and comments from people who attended.
import { useState } from 'react';
import { listEventFeedback } from '../../api/feedbackApi';
import useFetch from '../../hooks/useFetch';
import { LoadMessage } from '../Messages';
import Pagination from '../Pagination';

export default function FeedbackSection({ eventId, refreshKey }) {
  const [page, setPage] = useState(1);
  const request = useFetch(
    () => listEventFeedback(eventId, { page }),
    [eventId, page, refreshKey]
  );
  const feedback = request.data;

  return (
    <section className="box">
      <h2>Feedback</h2>
      <LoadMessage request={request} />
      {feedback?.count === 0 && <p>No feedback yet.</p>}
      {feedback?.count > 0 && (
        <>
          <p>
            Average rating: <strong>{feedback.averageRating}</strong> from {feedback.count}{' '}
            responses
          </p>
          <ul>
            {feedback.items.map((item) => (
              <li key={item._id}>
                <strong>{item.rating}/5</strong> {item.userName}
                {item.comment && `: ${item.comment}`}
              </li>
            ))}
          </ul>
        </>
      )}
      <Pagination pagination={request.pagination} onChange={setPage} />
    </section>
  );
}
