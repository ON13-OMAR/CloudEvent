const { layout, eventDetails } = require('./layout');

module.exports = ({ name, event }) => ({
  subject: `Registration cancelled: ${event.title}`,
  ...layout({
    name,
    paragraphs: ['Your registration has been cancelled.'],
    details: eventDetails(event),
  }),
});
