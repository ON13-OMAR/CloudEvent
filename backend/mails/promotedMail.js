const { layout, eventDetails } = require('./layout');

module.exports = ({ name, event, ticketCode }) => ({
  subject: `A seat opened up: ${event.title}`,
  ...layout({
    name,
    paragraphs: ['Good news: you moved from the waitlist and your seat is now confirmed.'],
    details: [...eventDetails(event), ['Ticket code', ticketCode]],
  }),
});
