import { errorMessage } from '../utils/format.js';

/** Shows the server's message (and validation details) for a failed request, with an optional retry. */
export default function ErrorState({ error, onRetry }) {
  if (!error) return null;
  const details = Array.isArray(error.details) ? error.details : null;
  return (
    <div className="alert error" role="alert">
      <strong>{errorMessage(error)}</strong>
      {details && (
        <ul>
          {details.map((d, i) => (
            <li key={i}>
              {d.path ? `${d.path}: ` : ''}
              {d.message}
            </li>
          ))}
        </ul>
      )}
      {error.requestId && <div className="small muted">Reference: {error.requestId}</div>}
      {onRetry && (
        <p style={{ marginTop: 8, marginBottom: 0 }}>
          <button type="button" className="btn small secondary" onClick={onRetry}>
            Try again
          </button>
        </p>
      )}
    </div>
  );
}
