import { useState } from 'react';
import { adminApi } from '../../api/services.js';
import { useFetch } from '../../hooks/useFetch.js';
import StatusBadge from '../../components/StatusBadge.jsx';
import Spinner from '../../components/Spinner.jsx';
import EmptyState from '../../components/EmptyState.jsx';
import ErrorState from '../../components/ErrorState.jsx';
import PageHeader from '../../components/PageHeader.jsx';

const today = () => new Date().toISOString().slice(0, 10);
const RESULT_TONE = { success: 'ok', denied: 'danger', failed: 'warn' };

/** Security audit log (DynamoDB): logins, denials, role changes, check-ins ... */
export default function Audit() {
  const [date, setDate] = useState(today());
  const [result, setResult] = useState('');
  const { data, loading, error, reload } = useFetch(
    () => adminApi.audit({ date, result, limit: 100 }),
    [date, result],
  );

  return (
    <>
      <PageHeader
        title="Audit log"
        subtitle="Who did what, and what was refused. Records are kept 90 days."
      />
      <div className="card filters" style={{ marginBottom: 16 }}>
        <div className="field">
          <label htmlFor="adate">Day (UTC)</label>
          <input
            id="adate"
            type="date"
            value={date}
            max={today()}
            onChange={(e) => setDate(e.target.value || today())}
          />
        </div>
        <div className="field">
          <label htmlFor="ares">Result</label>
          <select id="ares" value={result} onChange={(e) => setResult(e.target.value)}>
            <option value="">All</option>
            <option value="denied">Denied</option>
            <option value="failed">Failed</option>
            <option value="success">Success</option>
          </select>
        </div>
        <button className="btn secondary" onClick={reload}>
          Refresh
        </button>
      </div>
      {loading && <Spinner />}
      <ErrorState error={error} onRetry={reload} />
      {data && data.items.length === 0 && (
        <EmptyState icon="🧾" title="No records for this filter" />
      )}
      {data && data.items.length > 0 && (
        <div className="card flush">
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Action</th>
                  <th>Result</th>
                  <th>Status</th>
                  <th>Actor</th>
                  <th>Resource</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a) => (
                  <tr key={a.sk}>
                    <td className="small">{a.sk.split('#')[0].replace('T', ' ').slice(0, 19)}</td>
                    <td>{a.action}</td>
                    <td>
                      <span className={`badge ${RESULT_TONE[a.result] || ''}`}>{a.result}</span>
                    </td>
                    <td>{a.statusCode}</td>
                    <td className="small">
                      <StatusBadge status={a.actorRole} />
                      <div className="muted">{String(a.actorSub).slice(0, 8)}</div>
                    </td>
                    <td
                      className="small muted"
                      style={{ maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis' }}
                    >
                      {a.resource}
                    </td>
                    <td className="small">{a.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
