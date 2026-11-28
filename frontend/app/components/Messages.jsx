// Small pieces that tell the user what is happening.

// Result of an action (see hooks/useAction).
export function ActionMessage({ action }) {
  return (
    <>
      {action.error && <p className="message error">{action.error}</p>}
      {action.success && <p className="message success">{action.success}</p>}
    </>
  );
}

// State of data being loaded (see hooks/useFetch).
export function LoadMessage({ request }) {
  if (request.error) return <p className="message error">{request.error}</p>;
  if (request.loading && !request.data) return <p>Loading...</p>;
  return null;
}
