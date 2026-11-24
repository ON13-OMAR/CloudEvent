const { asyncHandler, ok, created, noContent, recordAudit } = require('@cloudevents/shared');
const venueService = require('../services/venue.service');

const create = asyncHandler(async (req, res) => {
  const venue = await venueService.createVenue(req.user, req.body);
  await recordAudit(req, {
    action: 'venue_create',
    resource: venue.id,
    result: 'success',
    statusCode: 201,
  });
  return created(res, venue);
});

const list = asyncHandler(async (req, res) => ok(res, await venueService.listVenues(req.query)));

const get = asyncHandler(async (req, res) => ok(res, await venueService.getVenue(req.params.id)));

const update = asyncHandler(async (req, res) =>
  ok(res, await venueService.updateVenue(req.user, req.params.id, req.body)),
);

const remove = asyncHandler(async (req, res) => {
  await venueService.deleteVenue(req.user, req.params.id);
  return noContent(res);
});

module.exports = { create, list, get, update, remove };
