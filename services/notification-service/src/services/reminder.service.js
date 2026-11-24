const shared = require('@cloudevents/shared');

const { pickSlot, rainWarning, logger } = shared;
const { ReadEvent, ReadVenue, ReadRegistration } = require('../readModels');
const { deliver } = require('./delivery.service');
const { render } = require('../templates');

const DAY_MS = 24 * 60 * 60 * 1000;
const SLOT_TOLERANCE_MS = 3 * 60 * 60 * 1000;

/**
 * Weather warning for an outdoor venue, from a fresh OpenWeatherMap forecast. Any failure just
 * means "no warning": a reminder must never be blocked by the weather API.
 * @returns {Promise<'OUTDOOR_RAIN_RISK'|null>}
 */
const weatherWarningFor = async (event, venue) => {
  if (!venue?.isOutdoor || !venue.location) return null;
  try {
    const slot = pickSlot(
      await shared.fetchForecast(venue.location.lat, venue.location.lng),
      event.startAt,
    );
    return slot && Math.abs(slot.at - event.startAt) <= SLOT_TOLERANCE_MS
      ? rainWarning(slot, true)
      : null;
  } catch (err) {
    logger.warn({ eventId: String(event._id), err: err.message }, 'reminder: weather unavailable');
    return null;
  }
};

/**
 * E-mails every confirmed attendee a reminder for one event (incl. the rain warning for outdoor
 * venues). Safe to run twice (schedule + sweep): the notification sort key is derived from the
 * event, so a second run finds `sent` records and skips them.
 *
 * @param {string} eventId
 * @param {Date} [now]
 * @returns {Promise<{eventId: string, skipped?: string, sent?: number, duplicates?: number, failed?: number}>}
 */
const sendRemindersForEvent = async (eventId, now = new Date()) => {
  const event = await ReadEvent.findById(eventId).lean();
  if (!event) return { eventId: String(eventId), skipped: 'EVENT_NOT_FOUND' };
  if (event.status !== 'published')
    return { eventId: String(eventId), skipped: `STATUS_${event.status}` };
  if (new Date(event.startAt) <= now)
    return { eventId: String(eventId), skipped: 'ALREADY_STARTED' };

  const [venue, regs] = await Promise.all([
    ReadVenue.findById(event.venueId).lean(),
    ReadRegistration.find({ eventId, status: 'confirmed' }).lean(),
  ]);
  const weatherWarning = await weatherWarningFor(event, venue);
  const sk = `${new Date(new Date(event.startAt).getTime() - DAY_MS).toISOString()}#reminder-${eventId}`;

  const result = { eventId: String(eventId), sent: 0, duplicates: 0, failed: 0, weatherWarning };
  for (const reg of regs) {
    try {
      const mail = render('REMINDER', {
        title: event.title,
        startAt: event.startAt,
        venue: venue && { name: venue.name, address: venue.address, city: venue.city },
        userName: reg.userName,
        ticketCode: reg.ticketCode,
        weatherWarning,
      });
      const outcome = await deliver({
        recipient: { userId: reg.userId, email: reg.userEmail, name: reg.userName },
        type: 'REMINDER',
        eventId,
        sk,
        mail,
      });
      result[outcome === 'sent' ? 'sent' : 'duplicates'] += 1;
    } catch (err) {
      logger.error(
        { eventId: String(eventId), userId: reg.userId, err: err.name },
        'reminder failed',
      );
      result.failed += 1;
    }
  }
  return result;
};

/**
 * Fallback for events whose Scheduler entry is missing (publish <24 h before the start, or the
 * scheduler was unavailable): reminders for published events starting within 24 h that have no
 * schedule. Run every 15 minutes by a scheduled rule.
 */
const sweep = async (now = new Date()) => {
  const events = await ReadEvent.find({
    status: 'published',
    reminderScheduled: { $ne: true },
    startAt: { $gt: now, $lte: new Date(now.getTime() + DAY_MS) },
  })
    .select('_id')
    .lean();
  const results = [];
  for (const e of events) results.push(await sendRemindersForEvent(String(e._id), now));
  return { swept: events.length, results };
};

module.exports = { sendRemindersForEvent, sweep, weatherWarningFor };
