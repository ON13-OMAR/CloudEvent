// Rating and comment. The server only accepts it after the event is over, once.
import { sendFeedback } from '../../api/feedbackApi';
import useAction from '../../hooks/useAction';
import useForm from '../../hooks/useForm';
import { ActionMessage } from '../Messages';

export default function FeedbackForm({ eventId }) {
  const { values, handleChange } = useForm({ rating: '5', comment: '' });
  const action = useAction();

  function handleSubmit(e) {
    e.preventDefault();
    action.run(() =>
      sendFeedback({ eventId, rating: Number(values.rating), comment: values.comment })
    );
  }

  return (
    <form onSubmit={handleSubmit}>
      <h3>Give feedback</h3>
      <label>
        Rating (1 to 5)
        <select name="rating" value={values.rating} onChange={handleChange}>
          {[5, 4, 3, 2, 1].map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label>
        Comment
        <textarea
          name="comment"
          maxLength={500}
          value={values.comment}
          onChange={handleChange}
        />
      </label>
      <button type="submit" disabled={action.busy}>
        Send feedback
      </button>
      <ActionMessage action={action} />
    </form>
  );
}
