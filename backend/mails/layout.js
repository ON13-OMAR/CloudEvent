// Shared look of every email: builds the HTML and the plain-text version together.

// Escapes user text for HTML. Entities already produced by the input sanitiser are kept.
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&(?!(amp|lt|gt|quot|#39);)/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// The "label: value" rows describing an event.
function eventDetails(event) {
  const venue = event.venue
    ? `${event.venue.name}, ${event.venue.address}, ${event.venue.city}`
    : event.city;
  return [
    ['Event', event.title],
    ['Date', event.date],
    ['Time', `${event.startTime} - ${event.endTime}`],
    ['Venue', venue],
  ];
}

function layout({ name, paragraphs, details = [] }) {
  const rows = details
    .map(([label, value]) => `<li><strong>${label}:</strong> ${escapeHtml(value)}</li>`)
    .join('');

  const html = [
    '<div style="font-family:Arial,sans-serif;line-height:1.5">',
    `<p>Hello ${escapeHtml(name)},</p>`,
    ...paragraphs.map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`),
    rows ? `<ul>${rows}</ul>` : '',
    '<p>CloudEvents</p>',
    '</div>',
  ].join('');

  const text = [
    `Hello ${name},`,
    '',
    ...paragraphs,
    '',
    ...details.map(([label, value]) => `${label}: ${value}`),
    '',
    'CloudEvents',
  ].join('\n');

  return { html, text };
}

module.exports = { layout, eventDetails, escapeHtml };
