/**
 * E-mail templates. Every value that originates from users (titles, names, announcement text...)
 * is HTML-escaped in the HTML part, and subjects are forced to a single line (header injection).
 */
const escapeHtml = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const oneLine = (v) =>
  String(v ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 200);

const formatWhen = (iso) =>
  iso ? `${new Date(iso).toUTCString().replace('GMT', 'UTC')}` : 'to be announced';

const venueLine = (venue) =>
  venue ? [venue.name, venue.address, venue.city].filter(Boolean).join(', ') : 'to be announced';

/** Builds {subject, text, html} from a title, intro lines and optional detail rows. */
const layout = ({ subject, heading, lines = [], details = [], footer }) => {
  const textBody = [
    heading,
    '',
    ...lines,
    ...(details.length ? ['', ...details.map(([k, v]) => `${k}: ${v}`)] : []),
    '',
    footer || 'CloudEvents',
  ].join('\n');
  const htmlBody = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto">
<h2 style="color:#1f3a5f">${escapeHtml(heading)}</h2>
${lines.map((l) => `<p>${escapeHtml(l).replace(/\n/g, '<br>')}</p>`).join('\n')}
${
  details.length
    ? `<table style="border-collapse:collapse">${details
        .map(
          ([k, v]) =>
            `<tr><td style="padding:2px 12px 2px 0;color:#555">${escapeHtml(k)}</td><td><strong>${escapeHtml(v)}</strong></td></tr>`,
        )
        .join('')}</table>`
    : ''
}
<p style="color:#888;font-size:12px">${escapeHtml(footer || 'CloudEvents')}</p></div>`;
  return { subject: oneLine(subject), text: textBody, html: htmlBody };
};

const common = (p) => [
  ['Event', p.eventTitle || p.title],
  ['When', formatWhen(p.startAt)],
  ['Where', venueLine(p.venue)],
];

const renderers = {
  REGISTRATION_CONFIRMED: (p) =>
    layout({
      subject: `You're registered: ${p.eventTitle}`,
      heading: `You're registered for ${p.eventTitle}`,
      lines: [`Hi ${p.userName}, your seat is confirmed. Show this ticket code at check-in.`],
      details: [...common(p), ['Ticket code', p.ticketCode]],
    }),
  WAITLISTED: (p) =>
    layout({
      subject: `You're on the waiting list: ${p.eventTitle}`,
      heading: `Waiting list for ${p.eventTitle}`,
      lines: [
        `Hi ${p.userName}, the event is full. You are number ${p.waitlistPosition} on the waiting list.`,
        "We'll e-mail you automatically if a seat becomes free.",
      ],
      details: common(p),
    }),
  WAITLIST_PROMOTED: (p) =>
    layout({
      subject: `Good news - a seat opened up: ${p.eventTitle}`,
      heading: `You got a seat for ${p.eventTitle}`,
      lines: [`Hi ${p.userName}, a seat became available and your registration is now confirmed.`],
      details: [...common(p), ['Ticket code', p.ticketCode]],
    }),
  REGISTRATION_CANCELLED: (p) =>
    layout({
      subject: `Registration cancelled: ${p.eventTitle}`,
      heading: `Your registration was cancelled`,
      lines: [`Hi ${p.userName}, your registration for ${p.eventTitle} has been cancelled.`],
      details: common(p),
    }),
  EVENT_UPDATED: (p) =>
    layout({
      subject: `Event updated: ${p.title}`,
      heading: `${p.title} has changed`,
      lines: [
        `The ${(p.changes || []).join(' and ') || 'details'} of this event changed. Please check the new details.`,
      ],
      details: common(p),
    }),
  EVENT_CANCELLED: (p) =>
    layout({
      subject: `Event cancelled: ${p.title}`,
      heading: `${p.title} has been cancelled`,
      lines: [
        "We're sorry - the organizer cancelled this event. Your registration is no longer valid.",
      ],
      details: common(p),
    }),
  ANNOUNCEMENT: (p) =>
    layout({
      subject: `[${p.eventTitle}] ${p.subject}`,
      heading: p.subject,
      lines: [p.body],
      details: [
        ['Event', p.eventTitle],
        ['When', formatWhen(p.startAt)],
      ],
      footer: 'Message from the organizer via CloudEvents',
    }),
  REMINDER: (p) =>
    layout({
      subject: `Reminder: ${p.title} is coming up`,
      heading: `${p.title} starts within 24 hours`,
      lines: [
        `Hi ${p.userName}, this is a reminder for your event.`,
        ...(p.weatherWarning === 'OUTDOOR_RAIN_RISK'
          ? [
              'Weather warning: rain or storms are likely and this is an outdoor venue. Bring a jacket or umbrella.',
            ]
          : []),
      ],
      details: [...common(p), ...(p.ticketCode ? [['Ticket code', p.ticketCode]] : [])],
    }),
};

/**
 * @param {string} type SQS message type or 'REMINDER'
 * @param {object} payload
 * @returns {{subject: string, text: string, html: string}}
 */
const render = (type, payload) => {
  const fn = renderers[type];
  if (!fn) throw new Error(`No e-mail template for ${type}`);
  return fn(payload);
};

module.exports = { render, escapeHtml, oneLine, formatWhen };
