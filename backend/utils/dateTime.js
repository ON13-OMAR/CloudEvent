// Date helpers. An event stores its calendar day (midnight UTC) plus "HH:mm" strings,
// which are wall-clock values in the application's time zone.
const DAY_MS = 24 * 60 * 60 * 1000;

// "2026-12-01" -> Date at 2026-12-01T00:00:00Z
function parseDateOnly(value) {
  return new Date(`${value}T00:00:00.000Z`);
}

function formatDateOnly(date) {
  return new Date(date).toISOString().slice(0, 10);
}

// True only for real calendar days (rejects 2026-02-30).
function isRealDate(value) {
  const date = parseDateOnly(value);
  return !Number.isNaN(date.getTime()) && formatDateOnly(date) === value;
}

// How far the time zone is ahead of UTC at a given instant, in milliseconds.
function zoneOffsetMs(instant, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (type) => Number(parts.find((p) => p.type === type).value);
  const wallClock = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second')
  );
  return wallClock - Math.floor(instant / 1000) * 1000;
}

// Calendar day + "HH:mm" in the given zone -> the real instant (handles daylight saving).
function combine(date, time, timeZone = 'UTC') {
  const guess = Date.parse(`${formatDateOnly(date)}T${time}:00.000Z`);
  const firstTry = guess - zoneOffsetMs(guess, timeZone);
  return new Date(guess - zoneOffsetMs(firstTry, timeZone));
}

// Today's calendar day ("YYYY-MM-DD") as seen in the time zone.
function todayString(timeZone = 'UTC', now = new Date()) {
  const instant = now.getTime();
  return formatDateOnly(new Date(instant + zoneOffsetMs(instant, timeZone)));
}

function addDays(dateString, days) {
  return formatDateOnly(new Date(parseDateOnly(dateString).getTime() + days * DAY_MS));
}

// Whole days from "from" to "to" (negative when "to" is earlier).
function daysBetween(from, to) {
  return Math.round((parseDateOnly(to) - parseDateOnly(from)) / DAY_MS);
}

// "HH:mm" strings compare correctly as text. Touching ranges (10-11, 11-12) do not overlap.
function timesOverlap(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}

function isPast(instant, now = new Date()) {
  return instant.getTime() <= now.getTime();
}

// True when "date" is between today and today + days (inclusive).
function isWithinDays(date, days, today) {
  const diff = daysBetween(today, date);
  return diff >= 0 && diff <= days;
}

module.exports = {
  DAY_MS,
  parseDateOnly,
  formatDateOnly,
  isRealDate,
  combine,
  todayString,
  addDays,
  daysBetween,
  timesOverlap,
  isPast,
  isWithinDays,
};
