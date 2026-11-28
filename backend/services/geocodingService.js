// External API: Nominatim (OpenStreetMap) turns a venue address into coordinates.
const axios = require('axios');
const env = require('../config/env');
const logger = require('../utils/logger');
const ApiError = require('../utils/ApiError');

const TIMEOUT_MS = 5000;

// Usage policy: at most one request per second. Calls queue up behind each other.
let queue = Promise.resolve();
let lastRequestAt = 0;

function waitForTurn() {
  queue = queue.then(async () => {
    const wait = lastRequestAt + env.nominatim.minIntervalMs - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastRequestAt = Date.now();
  });
  return queue;
}

// Returns { latitude, longitude }, or null when the address is unknown.
// Throws 502 when the service cannot be reached or answers with garbage.
async function geocode(address, city) {
  await waitForTurn();

  let data;
  try {
    ({ data } = await axios.get(`${env.nominatim.baseUrl}/search`, {
      params: { q: `${address}, ${city}`, format: 'jsonv2', limit: 1 },
      headers: { 'User-Agent': env.nominatim.userAgent },
      timeout: TIMEOUT_MS,
    }));
  } catch (err) {
    logger.warn('Nominatim request failed', { error: err.message });
    throw ApiError.badGateway('The geocoding service is unavailable');
  }

  if (!Array.isArray(data)) throw ApiError.badGateway('Unexpected geocoding response');
  if (data.length === 0) return null;

  const latitude = Number(data[0].lat);
  const longitude = Number(data[0].lon);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    throw ApiError.badGateway('Unexpected geocoding response');
  }
  return { latitude, longitude };
}

module.exports = { geocode };
