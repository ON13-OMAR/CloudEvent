import { STATUS_TONE } from '../utils/format.js';

export default function StatusBadge({ status }) {
  return (
    <span className={`badge ${STATUS_TONE[status] || ''}`}>{String(status).replace('_', ' ')}</span>
  );
}
