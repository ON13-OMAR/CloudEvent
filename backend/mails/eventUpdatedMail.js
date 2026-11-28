const { layout, eventDetails } = require('./layout');

// changes: list of what changed, e.g. ['date or time', 'venue']
module.exports = ({ name, event, changes = [] }) => ({
  subject: `Event updated: ${event.title}`,
  ...layout({
    name,
    paragraphs: [
      `The ${changes.join(' and ') || 'details'} of an event you registered for changed.`,
      'Here are the current details:',
    ],
    details: eventDetails(event),
  }),
});
