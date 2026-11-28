const { layout, eventDetails } = require('./layout');

// One sentence describing the forecast, or nothing when the weather service failed.
function forecastLine(forecast) {
  if (!forecast) return [];
  const rain =
    forecast.precipitationProbability === null
      ? ''
      : `, ${forecast.precipitationProbability}% chance of rain`;
  return [
    `Weather forecast: ${forecast.summary}, ${forecast.tempMin}°C to ${forecast.tempMax}°C${rain}.`,
  ];
}

module.exports = ({ name, event, ticketCode, forecast }) => ({
  subject: `Reminder: ${event.title} starts soon`,
  ...layout({
    name,
    paragraphs: ['This is a reminder that your event is coming up.', ...forecastLine(forecast)],
    details: [...eventDetails(event), ['Ticket code', ticketCode]],
  }),
});
