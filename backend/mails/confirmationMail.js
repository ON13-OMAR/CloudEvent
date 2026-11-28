const { layout, eventDetails } = require('./layout');

module.exports = ({ name, event, ticketCode }) => ({
  subject: `Registration confirmed: ${event.title}`,
  ...layout({
    name,
    paragraphs: ['Your seat is confirmed. Show your ticket code at the entrance.'],
    details: [...eventDetails(event), ['Ticket code', ticketCode]],
  }),
});
