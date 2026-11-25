const DATE = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const TIME = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' });
const FULL = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export const formatDate = (iso) => (iso ? DATE.format(new Date(iso)) : '-');
export const formatDateTime = (iso) => (iso ? FULL.format(new Date(iso)) : '-');

/** "Wed, 5 Mar 2030, 10:00 - 12:00" (end date shown only when it differs). */
export const formatRange = (startIso, endIso) => {
  if (!startIso) return '-';
  const s = new Date(startIso);
  const e = endIso ? new Date(endIso) : null;
  if (!e) return `${DATE.format(s)}, ${TIME.format(s)}`;
  const sameDay = s.toDateString() === e.toDateString();
  return sameDay
    ? `${DATE.format(s)}, ${TIME.format(s)} - ${TIME.format(e)}`
    : `${FULL.format(s)} - ${FULL.format(e)}`;
};

const pad = (n) => String(n).padStart(2, '0');

/** ISO string -> value for <input type="datetime-local"> in the user's time zone. */
export const toLocalInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** <input type="datetime-local"> value -> UTC ISO string the API expects. */
export const fromLocalInput = (value) => (value ? new Date(value).toISOString() : '');

export const percent = (ratio) =>
  ratio === null || ratio === undefined ? '-' : `${Math.round(ratio * 100)}%`;

export const cap = (s = '') => s.charAt(0).toUpperCase() + s.slice(1);

/** Human readable message for any thrown value. */
export const errorMessage = (err) => err?.message || 'Something went wrong';

/** badge colour per status keyword */
export const STATUS_TONE = {
  draft: 'neutral',
  published: 'ok',
  cancelled: 'danger',
  completed: 'info',
  confirmed: 'ok',
  waitlisted: 'warn',
  checked_in: 'info',
  active: 'ok',
  disabled: 'danger',
  sent: 'ok',
  failed: 'danger',
  pending: 'warn',
  admin: 'danger',
  organizer: 'info',
  attendee: 'neutral',
};

export const CATEGORIES = [
  'conference',
  'workshop',
  'seminar',
  'meetup',
  'concert',
  'sports',
  'networking',
  'other',
];
