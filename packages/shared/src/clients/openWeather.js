const { getEnv } = require('../config/env');
const { getSecret } = require('../config/secrets');
const { AppError } = require('../utils/AppError');
const { logger } = require('../utils/logger');

const TIMEOUT_MS = 3000;

/**
 * Fetches the OpenWeatherMap 5-day / 3-hour forecast for a coordinate and normalises the slots.
 * The API key lives in Secrets Manager (name from OPENWEATHER_SECRET_NAME) and never in env vars.
 * Shared by event-service (weather endpoint) and notification-service (reminder e-mails).
 *
 * @param {number} lat
 * @param {number} lng
 * @returns {Promise<Array<{at: Date, temp: number, description: string, conditionId: number, pop: number, windSpeed: number, rainMm: number}>>}
 * @throws {AppError} 503 WEATHER_NOT_CONFIGURED (no key) | 502 UPSTREAM_ERROR (timeout/5xx/bad key)
 */
const fetchForecast = async (lat, lng) => {
  const env = getEnv();
  let key;
  try {
    key = await getSecret(env.OPENWEATHER_SECRET_NAME);
  } catch {
    throw new AppError(503, 'WEATHER_NOT_CONFIGURED', 'Weather service is not configured');
  }

  const url = new URL('/data/2.5/forecast', env.OPENWEATHER_URL);
  url.search = new URLSearchParams({
    lat: String(lat),
    lon: String(lng),
    units: 'metric',
    appid: key,
  }).toString();

  let body;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`OpenWeatherMap responded ${res.status}`);
      body = await res.json();
      break;
    } catch (err) {
      // never log the URL: it contains the API key
      logger.warn({ attempt, err: err.message }, 'openweather request failed');
      if (attempt === 2) {
        throw new AppError(502, 'UPSTREAM_ERROR', 'Weather service is unavailable');
      }
    }
  }

  return (body.list || []).map((s) => ({
    at: new Date(s.dt * 1000),
    temp: s.main?.temp,
    description: s.weather?.[0]?.description || '',
    conditionId: s.weather?.[0]?.id || 0,
    pop: s.pop ?? 0,
    windSpeed: s.wind?.speed ?? 0,
    rainMm: s.rain?.['3h'] ?? 0,
  }));
};

module.exports = { fetchForecast };
