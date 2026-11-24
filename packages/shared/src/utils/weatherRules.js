const RAIN_PROBABILITY_THRESHOLD = 0.5;

/** OpenWeatherMap condition groups: 2xx thunderstorm, 3xx drizzle, 5xx rain. */
const isWetCondition = (id) => id >= 200 && id < 600;

/**
 * Picks the forecast slot closest in time to the target.
 * @param {Array<{at: Date}>} slots
 * @param {Date} target
 */
const pickSlot = (slots, target) =>
  slots.reduce(
    (best, s) => (!best || Math.abs(s.at - target) < Math.abs(best.at - target) ? s : best),
    null,
  );

/**
 * @param {{pop: number, conditionId: number}} slot
 * @param {boolean} isOutdoor
 * @returns {'OUTDOOR_RAIN_RISK'|null} warning code for outdoor venues with likely rain/storms
 */
const rainWarning = (slot, isOutdoor) =>
  isOutdoor && (slot.pop >= RAIN_PROBABILITY_THRESHOLD || isWetCondition(slot.conditionId))
    ? 'OUTDOOR_RAIN_RISK'
    : null;

/** Client-facing weather summary for one forecast slot. */
const summariseSlot = (slot, isOutdoor) => ({
  available: true,
  forecastAt: slot.at,
  temperatureC: slot.temp,
  description: slot.description,
  rainProbability: slot.pop,
  windSpeedMs: slot.windSpeed,
  warning: rainWarning(slot, isOutdoor),
});

module.exports = { pickSlot, rainWarning, summariseSlot, RAIN_PROBABILITY_THRESHOLD };
