// Admin: numbers for the whole system, and a button to send reminder emails now.
import { runReminders } from '../../api/notificationsApi';
import { getAdminStats } from '../../api/reportsApi';
import { ActionMessage, LoadMessage } from '../../components/Messages';
import useAction from '../../hooks/useAction';
import useFetch from '../../hooks/useFetch';
import { formatDate } from '../../utils/format';

// A two-column table from an object such as { admin: 1, attendee: 5 }.
function CountTable({ title, counts }) {
  return (
    <section className="box">
      <h2>{title}</h2>
      <table className="narrow">
        <tbody>
          {Object.entries(counts).map(([label, count]) => (
            <tr key={label}>
              <th>{label}</th>
              <td>{count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default function StatsPage() {
  const request = useFetch(getAdminStats);
  const action = useAction();
  const stats = request.data;

  function handleReminders() {
    action.run(async () => {
      const { data } = await runReminders();
      return {
        message: `Events processed: ${data.eventsProcessed}. Emails sent: ${data.emailsSent}.`,
      };
    });
  }

  return (
    <>
      <h1>Statistics</h1>
      <section className="box">
        <p>Email attendees of events starting in the next 24 hours.</p>
        <button type="button" disabled={action.busy} onClick={handleReminders}>
          Send reminders now
        </button>
        <ActionMessage action={action} />
      </section>

      <LoadMessage request={request} />
      {stats && (
        <>
          <CountTable title="Users by role" counts={stats.usersByRole} />
          <CountTable title="Events by status" counts={stats.eventsByStatus} />
          <CountTable title="Registrations by status" counts={stats.registrationsByStatus} />
          <CountTable
            title="Top events by registrations"
            counts={Object.fromEntries(
              stats.topEvents.map((e) => [e.title || e.eventId, e.registrations])
            )}
          />
          <CountTable
            title="Registrations in the last 7 days"
            counts={Object.fromEntries(
              stats.registrationsLast7Days.map((d) => [formatDate(d.date), d.count])
            )}
          />
        </>
      )}
    </>
  );
}
