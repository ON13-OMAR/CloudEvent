// External API: Open-Meteo daily forecast for one day at the venue's coordinates.
const axios = require('axios');
const env = require('../config/env');
const logger = require('../utils/logger');
const ApiError = require('../utils/ApiError');

const TIMEOUT_MS = 5000;

// WMO weather codes grouped into short descriptions.
const SUMMARIES = [
  { codes: [0], text: 'Clear sky' },
  { codes: [1, 2], text: 'Partly cloudy' },
  { codes: [3], text: 'Overcast' },
  { codes: [45, 48], text: 'Fog' },
  { codes: [51, 53, 55, 56, 57], text: 'Drizzle' },
  { codes: [61, 63, 65, 66, 67], text: 'Rain' },
  { codes: [71, 73, 75, 77], text: 'Snow' },
  { codes: [80, 81, 82], text: 'Rain showers' },
  { codes: [85, 86], text: 'Snow showers' },
  { codes: [95, 96, 99], text: 'Thunderstorm' },
];

const describeCode = (code) =>
  SUMMARIES.find((entry) => entry.codes.includes(code))?.text || 'Unknown conditions';

// date: "YYYY-MM-DD"
async function getForecast(latitude, longitude, date) {
  let data;
  try {
    ({ data } = await axios.get(`${env.openMeteoBaseUrl}/v1/forecast`, {
      params: {
        latitude,
        longitude,
        daily:
          'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code',
        timezone: 'auto',
        start_date: date,
        end_date: date,
      },
      timeout: TIMEOUT_MS,
    }));
  } catch (err) {
    logger.warn('Open-Meteo request failed', { error: err.message });
    throw ApiError.badGateway('The weather service is unavailable');
  }

  const daily = data?.daily;
  const tempMax = daily?.temperature_2m_max?.[0];
  const tempMin = daily?.temperature_2m_min?.[0];
  if (typeof tempMax !== 'number' || typeof tempMin !== 'number') {
    throw ApiError.badGateway('No forecast is available for this date');
  }

  return {
    date,
    tempMax,
    tempMin,
    precipitationProbability: daily.precipitation_probability_max?.[0] ?? null,
    summary: describeCode(daily.weather_code?.[0]),
  };
}

module.exports = { getForecast };
