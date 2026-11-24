const { pickSlot, rainWarning, summariseSlot } = require('@cloudevents/shared');
const { fetchForecast } = require('../clients/openWeather.client');

const CACHE_TTL_MS = 60 * 60 * 1000;
const FORECAST_WINDOW_MS = 5 * 24 * 60 * 60 * 1000;
/**
 * Weather for an event at its venue. Results are cached on the event for one hour (cost control).
 * Events outside the 5-day forecast window (or already over) answer `available:false` with a reason.
 *
 * @param {import('mongoose').Document} event
 * @param {{location: {lat: number, lng: number}, isOutdoor: boolean}} venue
 * @param {Date} [now]
 */
const getWeather = async (event, venue, now = new Date()) => {
  if (event.endAt <= now) return { available: false, reason: 'EVENT_PAST' };
  if (event.startAt - now > FORECAST_WINDOW_MS) {
    return { available: false, reason: 'BEYOND_FORECAST_WINDOW' };
  }

  const cache = event.weatherCache;
  if (cache?.data && cache.fetchedAt && now - cache.fetchedAt < CACHE_TTL_MS) {
    return { ...cache.data, cached: true };
  }

  const slots = await fetchForecast(venue.location.lat, venue.location.lng);
  const slot = pickSlot(slots, event.startAt);
  if (!slot || Math.abs(slot.at - event.startAt) > 3 * 60 * 60 * 1000) {
    return { available: false, reason: 'NO_FORECAST_FOR_TIME' };
  }
  const data = summariseSlot(slot, venue.isOutdoor);
  event.weatherCache = { data, fetchedAt: now };
  await event.save();
  return { ...data, cached: false };
};

module.exports = { getWeather, pickSlot, rainWarning, CACHE_TTL_MS };
