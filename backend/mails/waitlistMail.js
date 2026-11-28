const { layout, eventDetails } = require('./layout');

module.exports = ({ name, event, waitlistPosition }) => ({
  subject: `You are on the waitlist: ${event.title}`,
  ...layout({
    name,
    paragraphs: [
      'The event is full, so you have been added to the waitlist.',
      'We will email you if a seat becomes free.',
    ],
    details: [...eventDetails(event), ['Waitlist position', waitlistPosition]],
  }),
});
