// The event's numbers and the CSV download.
import { downloadCsv, getEventReport } from '../../api/reportsApi';
import useAction from '../../hooks/useAction';
import useFetch from '../../hooks/useFetch';
import { saveFile } from '../../utils/helpers';
import { ActionMessage, LoadMessage } from '../Messages';

export default function ReportSection({ eventId, refreshKey }) {
  const request = useFetch(() => getEventReport(eventId), [eventId, refreshKey]);
  const action = useAction();
  const report = request.data;

  const rows = report
    ? [
        ['Capacity', report.capacity],
        ['Confirmed', report.confirmed],
        ['Waiting', report.waiting],
        ['Cancelled', report.cancelled],
        ['Checked in', report.checkedIn],
        ['Capacity used', `${report.capacityUsagePercent}%`],
        ['Attendance', `${report.attendanceRatePercent}%`],
        ['Average rating', report.averageRating ?? 'No ratings yet'],
        ['Feedback received', report.feedbackCount],
      ]
    : [];

  function handleDownload() {
    action.run(async () => {
      const file = await downloadCsv(eventId);
      saveFile(file, `registrations-${eventId}.csv`);
      return { message: 'CSV downloaded' };
    });
  }

  return (
    <section className="box">
      <h2>Report</h2>
      <LoadMessage request={request} />
      {report && (
        <table className="narrow">
          <tbody>
            {rows.map(([label, value]) => (
              <tr key={label}>
                <th>{label}</th>
                <td>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button type="button" disabled={action.busy} onClick={handleDownload}>
        Download CSV
      </button>
      <ActionMessage action={action} />
    </section>
  );
}
