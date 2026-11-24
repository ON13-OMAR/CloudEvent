const { AppError, ROLES, EVENT_STATUS, getPagination, paginated } = require('@cloudevents/shared');
const Venue = require('../models/venue.model');
const Event = require('../models/event.model');
const { geocode } = require('../clients/nominatim.client');
const { escapeRegex } = require('../utils/timeRules');

const toVenueDto = (v) => ({
  id: String(v._id),
  name: v.name,
  address: v.address,
  city: v.city,
  location: { lat: v.location.lat, lng: v.location.lng },
  maxCapacity: v.maxCapacity,
  isOutdoor: v.isOutdoor,
  createdBy: v.createdBy,
  createdAt: v.createdAt,
});

/** @throws {AppError} 400 ADDRESS_NOT_FOUND when Nominatim cannot resolve the address (502 if it is down) */
const geocodeOrFail = async (address) => {
  const hit = await geocode(address);
  if (!hit) throw new AppError(400, 'ADDRESS_NOT_FOUND', 'The address could not be located');
  return hit;
};

const loadVenue = async (id) => {
  const venue = await Venue.findById(id);
  if (!venue) throw new AppError(404, 'VENUE_NOT_FOUND', 'Venue not found');
  return venue;
};

const assertCanManage = (user, venue) => {
  if (user.role !== ROLES.ADMIN && venue.createdBy !== user.sub) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Only the venue creator or an admin can change this venue',
    );
  }
};

/**
 * Creates a venue. The address is geocoded through Nominatim; lat/lng/city come from there, never from the client.
 */
const createVenue = async (user, input) => {
  const geo = await geocodeOrFail(input.address);
  const venue = await Venue.create({
    name: input.name,
    address: input.address,
    city: geo.city,
    location: { lat: geo.lat, lng: geo.lng },
    maxCapacity: input.maxCapacity,
    isOutdoor: input.isOutdoor,
    createdBy: user.sub,
  });
  return toVenueDto(venue);
};

const listVenues = async (query) => {
  const filter = {};
  if (query.city) filter.city = new RegExp(`^${escapeRegex(query.city)}$`, 'i');
  if (query.q) filter.$text = { $search: query.q };
  const { skip, limit } = getPagination(query);
  const [items, total] = await Promise.all([
    Venue.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
    Venue.countDocuments(filter),
  ]);
  return paginated(items.map(toVenueDto), total, query);
};

const getVenue = async (id) => toVenueDto(await loadVenue(id));

/**
 * Updates a venue (creator or admin). Re-geocodes only when the address changed. The maximum
 * capacity cannot drop below the capacity of any upcoming, non-cancelled event held there.
 */
const updateVenue = async (user, id, input, now = new Date()) => {
  const venue = await loadVenue(id);
  assertCanManage(user, venue);

  if (input.maxCapacity < venue.maxCapacity) {
    const tooBig = await Event.find({
      venueId: venue._id,
      status: { $in: [EVENT_STATUS.DRAFT, EVENT_STATUS.PUBLISHED] },
      endAt: { $gt: now },
      capacity: { $gt: input.maxCapacity },
    })
      .select('title capacity')
      .lean();
    if (tooBig.length) {
      throw new AppError(
        409,
        'CAPACITY_BELOW_EVENTS',
        'Maximum capacity is lower than the capacity of upcoming events at this venue',
        tooBig.map((e) => ({ eventId: String(e._id), title: e.title, capacity: e.capacity })),
      );
    }
  }

  if (input.address !== venue.address) {
    const geo = await geocodeOrFail(input.address);
    venue.city = geo.city;
    venue.location = { lat: geo.lat, lng: geo.lng };
  }
  venue.name = input.name;
  venue.address = input.address;
  venue.maxCapacity = input.maxCapacity;
  venue.isOutdoor = input.isOutdoor;
  await venue.save();
  return toVenueDto(venue);
};

/** Deletes a venue that no event references (creator or admin). */
const deleteVenue = async (user, id) => {
  const venue = await loadVenue(id);
  assertCanManage(user, venue);
  if (await Event.exists({ venueId: venue._id })) {
    throw new AppError(409, 'VENUE_IN_USE', 'Venue has events and cannot be deleted');
  }
  await venue.deleteOne();
};

module.exports = {
  createVenue,
  listVenues,
  getVenue,
  updateVenue,
  deleteVenue,
  loadVenue,
  toVenueDto,
};
