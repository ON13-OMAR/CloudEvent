const { AppError, getEnv, logger } = require('@cloudevents/shared');

// Nominatim usage policy: max 1 request/second, identifying User-Agent, cache results.
const USER_AGENT = 'CloudEvents-Coursework/1.0 (university cloud computing project)';
const MIN_INTERVAL_MS = 1100;
const TIMEOUT_MS = 5000;

const cache = new Map();
let lastCall = 0;
let queue = Promise.resolve();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Serialises calls and spaces them at least MIN_INTERVAL_MS apart (per Lambda container). */
const throttled = (fn) => {
  const run = queue.then(async () => {
    const wait = lastCall + MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    return fn();
  });
  queue = run.catch(() => {});
  return run;
};

/**
 * Geocodes a free-text address with OpenStreetMap Nominatim.
 * @param {string} address
 * @returns {Promise<{lat: number, lng: number, city: string, displayName: string}|null>} null when not found
 * @throws {AppError} 502 UPSTREAM_ERROR when Nominatim is unreachable or answers with an error
 */
const geocode = async (address) => {
  const key = address.trim().toLowerCase();
  if (cache.has(key)) return cache.get(key);

  const url = new URL('/search', getEnv().NOMINATIM_URL);
  url.search = new URLSearchParams({
    q: address,
    format: 'jsonv2',
    limit: '1',
    addressdetails: '1',
    'accept-language': 'en',
  }).toString();

  let results;
  try {
    results = await throttled(async () => {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`Nominatim responded ${res.status}`);
      return res.json();
    });
  } catch (err) {
    logger.error({ err: err.message }, 'nominatim request failed');
    throw new AppError(502, 'UPSTREAM_ERROR', 'Geocoding service is unavailable');
  }

  if (!Array.isArray(results) || results.length === 0) {
    cache.set(key, null);
    return null;
  }
  const hit = results[0];
  const a = hit.address || {};
  const found = {
    lat: Number(hit.lat),
    lng: Number(hit.lon),
    city: a.city || a.town || a.village || a.municipality || a.state || a.county || 'Unknown',
    displayName: hit.display_name,
  };
  cache.set(key, found);
  return found;
};

const clearGeocodeCache = () => cache.clear();

module.exports = { geocode, clearGeocodeCache, USER_AGENT };
