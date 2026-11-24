// The OpenWeatherMap client is shared with notification-service (reminder e-mails).
const { fetchForecast } = require('@cloudevents/shared');

module.exports = { fetchForecast };
