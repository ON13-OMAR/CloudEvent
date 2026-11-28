const { layout, eventDetails } = require('./layout');

module.exports = ({ name, event, reason }) => ({
  subject: `Event cancelled: ${event.title}`,
  ...layout({
    name,
    paragraphs: [
      'We are sorry, this event has been cancelled and your registration with it.',
      ...(reason ? [`Reason: ${reason}`] : []),
    ],
    details: eventDetails(event),
  }),
});
