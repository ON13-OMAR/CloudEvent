// Notification & Reporting component: numbers gathered from the other components.
const eventService = require('./eventService');
const registrationService = require('./registrationService');
const feedbackService = require('./feedbackService');
const userService = require('./userService');
const storageService = require('./storageService');
const metricsService = require('./metricsService');
const env = require('../config/env');
const { buildCsv } = require('../utils/csv');
const dates = require('../utils/dateTime');

const CSV_COLUMNS = [
  { key: 'name', header: 'name' },
  { key: 'email', header: 'email' },
  { key: 'ticketCode', header: 'ticketCode' },
  { key: 'status', header: 'status' },
  { key: 'registeredAt', header: 'registeredAt' },
  { key: 'checkedInAt', header: 'checkedInAt' },
];

// Percentage with one decimal; 0 when there is nothing to divide by.
const percent = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);

async function eventReport(user, eventId) {
  const event = await eventService.getManagedEvent(user, eventId);
  const [counts, feedback] = await Promise.all([
    registrationService.countByStatus(eventId),
    feedbackService.getSummary(eventId),
  ]);

  const checkedIn = counts['checked-in'];
  const seatsTaken = counts.confirmed + checkedIn;

  return {
    eventId: event._id,
    title: event.title,
    status: event.status,
    capacity: event.capacity,
    confirmed: counts.confirmed,
    waiting: counts.waiting,
    cancelled: counts.cancelled,
    checkedIn,
    capacityUsagePercent: percent(seatsTaken, event.capacity),
    attendanceRatePercent: percent(checkedIn, seatsTaken),
    averageRating: feedback.averageRating,
    feedbackCount: feedback.count,
  };
}

async function eventCsv(user, eventId) {
  await eventService.getManagedEvent(user, eventId);
  const registrations = await registrationService.listForExport(eventId);

  const csv = buildCsv(
    CSV_COLUMNS,
    registrations.map((r) => ({
      name: r.user?.name,
      email: r.user?.email,
      ticketCode: r.ticketCode,
      status: r.status,
      registeredAt: r.registeredAt,
      checkedInAt: r.checkedInAt,
    }))
  );

  // Keeping a copy in S3 is optional: the download works even if it fails.
  const exportKey = await storageService.putExport(eventId, csv);
  if (exportKey) await metricsService.record('ReportExported');

  return { filename: `registrations-${eventId}.csv`, csv, exportKey };
}

// Registrations per day for the last 7 days, including days with none.
async function lastSevenDays() {
  const today = dates.todayString(env.timeZone);
  const days = [6, 5, 4, 3, 2, 1, 0].map((back) => dates.addDays(today, -back));
  const since = dates.combine(days[0], '00:00', env.timeZone);
  const counts = await registrationService.countByDay(since);
  return days.map((date) => ({ date, count: counts.get(date) || 0 }));
}

async function adminStats() {
  const [usersByRole, eventsByStatus, registrationsByStatus, top, registrationsLast7Days] =
    await Promise.all([
      userService.countByRole(),
      eventService.countByStatus(),
      registrationService.countByStatus(),
      registrationService.topEvents(5),
      lastSevenDays(),
    ]);

  const summaries = await eventService.getEventSummaries(top.map((t) => t.eventId));

  return {
    usersByRole,
    eventsByStatus,
    registrationsByStatus,
    topEvents: top.map((t) => ({
      ...t,
      title: summaries.get(t.eventId)?.title || null,
    })),
    registrationsLast7Days,
  };
}

module.exports = { eventReport, eventCsv, adminStats };
