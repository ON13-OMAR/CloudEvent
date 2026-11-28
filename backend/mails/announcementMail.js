const { layout, eventDetails } = require('./layout');

// A free message written by the organizer.
module.exports = ({ name, event, subject, message }) => ({
  subject,
  ...layout({ name, paragraphs: [message], details: eventDetails(event) }),
});
