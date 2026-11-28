// Event component: venues. Real logic: geocoding and protection of scheduled events.
const Venue = require('../models/Venue');
const geocodingService = require('./geocodingService');
const metricsService = require('./metricsService');
const ApiError = require('../utils/ApiError');
const logger = require('../utils/logger');
const { getPagination, buildMeta, escapeRegex } = require('../utils/pagination');

// Lazy require: eventService also requires this file.
const events = () => require('./eventService');

const GEOCODE_WARNING =
  'The address could not be located, so the venue was saved without coordinates. ' +
  'The map and weather forecast are unavailable for it.';
const DUPLICATE_MESSAGE = 'A venue with this name and address already exists';

// A geocoding problem must never stop a venue from being saved.
async function locate(address, city) {
  try {
    const coordinates = await geocodingService.geocode(address, city);
    if (coordinates) return { coordinates };
  } catch (err) {
    logger.warn('Saving venue without coordinates', { error: err.message });
  }
  return { coordinates: { latitude: null, longitude: null }, warning: GEOCODE_WARNING };
}

// Checked before geocoding to avoid a useless external call; the unique index is the guarantee.
async function assertUnique(name, address, excludeId) {
  const filter = { name, address };
  if (excludeId) filter._id = { $ne: excludeId };
  if (await Venue.exists(filter)) throw ApiError.conflict(DUPLICATE_MESSAGE);
}

const withWarning = (venue, warning) => (warning ? { ...venue, warning } : venue);

async function createVenue(user, data) {
  await assertUnique(data.name, data.address);
  const { coordinates, warning } = await locate(data.address, data.city);
  const venue = await Venue.create({ ...data, ...coordinates, createdBy: user.id });
  await metricsService.record('VenueCreated');
  return withWarning(venue.toObject(), warning);
}

async function listVenues(query) {
  const filter = {};
  if (query.city) filter.city = new RegExp(`^${escapeRegex(query.city)}$`, 'i');
  if (query.q) {
    const pattern = new RegExp(escapeRegex(query.q), 'i');
    filter.$or = [{ name: pattern }, { address: pattern }, { city: pattern }];
  }

  const page = getPagination(query);
  const [items, total] = await Promise.all([
    Venue.find(filter).sort({ name: 1, _id: 1 }).skip(page.skip).limit(page.limit).lean(),
    Venue.countDocuments(filter),
  ]);
  return { items, pagination: buildMeta(page, total) };
}

async function getVenueOrThrow(venueId) {
  const venue = await Venue.findById(venueId).lean();
  if (!venue) throw ApiError.notFound('Venue not found');
  return venue;
}

async function updateVenue(venueId, changes) {
  const venue = await getVenueOrThrow(venueId);
  const name = changes.name ?? venue.name;
  const address = changes.address ?? venue.address;
  const city = changes.city ?? venue.city;

  if (name !== venue.name || address !== venue.address) {
    await assertUnique(name, address, venueId);
  }

  // The venue cannot become smaller than an event already planned in it.
  if (changes.maxCapacity !== undefined && changes.maxCapacity < venue.maxCapacity) {
    const needed = await events().getLargestUpcomingCapacity(venueId);
    if (changes.maxCapacity < needed) {
      throw ApiError.conflict(`An upcoming event here needs a capacity of ${needed}`);
    }
  }

  const update = { ...changes };
  let warning;
  const moved = address !== venue.address || city !== venue.city;
  if (moved) {
    const result = await locate(address, city);
    Object.assign(update, result.coordinates);
    warning = result.warning;
  }

  const updated = await Venue.findByIdAndUpdate(venueId, update, {
    new: true,
    runValidators: true,
  }).lean();

  // Events keep a copy of the city for searching.
  if (city !== venue.city) await events().syncVenueCity(venueId, city);

  return withWarning(updated, warning);
}

async function deleteVenue(venueId) {
  await getVenueOrThrow(venueId);
  if (await events().hasUpcomingEventsAtVenue(venueId)) {
    throw ApiError.conflict('This venue has upcoming events and cannot be deleted');
  }
  await Venue.deleteOne({ _id: venueId });
}

// ---- Used by eventService ----

// Returns null instead of throwing (an old event may point at a deleted venue).
const findVenue = (venueId) => Venue.findById(venueId).lean();

async function getVenuesByIds(ids) {
  const venues = await Venue.find({ _id: { $in: ids } }).lean();
  return new Map(venues.map((v) => [String(v._id), v]));
}

module.exports = {
  createVenue,
  listVenues,
  getVenueOrThrow,
  updateVenue,
  deleteVenue,
  findVenue,
  getVenuesByIds,
};
