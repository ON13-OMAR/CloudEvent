// "2026-12-02" -> "Wed, 2 Dec 2026"
export function formatDate(day) {
  if (!day) return '-';
  // UTC keeps the calendar day the same in every time zone.
  return new Date(`${day.slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

// Full timestamp -> "27 Nov 2026, 11:06"
export function formatDateTime(value) {
  if (!value) return '-';
  return new Date(value).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// "event_updated" -> "event updated"
export const readable = (text) => String(text || '').replace(/_/g, ' ');
