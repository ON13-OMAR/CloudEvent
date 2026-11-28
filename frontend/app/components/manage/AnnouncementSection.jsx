// Email a message to everyone with a confirmed seat.
import { sendAnnouncement } from '../../api/notificationsApi';
import useAction from '../../hooks/useAction';
import useForm from '../../hooks/useForm';
import { ActionMessage } from '../Messages';

export default function AnnouncementSection({ eventId, onSent }) {
  const { values, handleChange, resetForm } = useForm({ subject: '', message: '' });
  const action = useAction();

  function handleSubmit(e) {
    e.preventDefault();
    action.run(
      async () => {
        const response = await sendAnnouncement({ eventId, ...values });
        const { queued, recipients } = response.data;
        return { message: `Sent to ${queued} of ${recipients} attendees` };
      },
      () => {
        resetForm();
        onSent();
      }
    );
  }

  return (
    <section className="box">
      <h2>Send an announcement</h2>
      <form onSubmit={handleSubmit}>
        <label>
          Subject
          <input
            name="subject"
            required
            minLength={3}
            maxLength={150}
            value={values.subject}
            onChange={handleChange}
          />
        </label>
        <label>
          Message
          <textarea
            name="message"
            required
            maxLength={2000}
            rows={4}
            value={values.message}
            onChange={handleChange}
          />
        </label>
        <button type="submit" disabled={action.busy}>
          Send
        </button>
        <ActionMessage action={action} />
      </form>
    </section>
  );
}
