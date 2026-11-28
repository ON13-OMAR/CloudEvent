const venueService = require('../services/venueService');
const asyncHandler = require('../utils/asyncHandler');
const { success, paginated, noContent } = require('../utils/response');

const create = asyncHandler(async (req, res) => {
  const venue = await venueService.createVenue(req.user, req.body);
  success(res, venue, 201, 'Venue created');
});

const list = asyncHandler(async (req, res) => {
  const { items, pagination } = await venueService.listVenues(req.query);
  paginated(res, items, pagination);
});

const getOne = asyncHandler(async (req, res) => {
  success(res, await venueService.getVenueOrThrow(req.params.id));
});

const update = asyncHandler(async (req, res) => {
  const venue = await venueService.updateVenue(req.params.id, req.body);
  success(res, venue, 200, 'Venue updated');
});

const remove = asyncHandler(async (req, res) => {
  await venueService.deleteVenue(req.params.id);
  noContent(res);
});

module.exports = { create, list, getOne, update, remove };
