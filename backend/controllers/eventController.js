const eventService = require('../services/eventService');
const asyncHandler = require('../utils/asyncHandler');
const { success, paginated, noContent } = require('../utils/response');

const create = asyncHandler(async (req, res) => {
  const event = await eventService.createEvent(req.user, req.body);
  success(res, event, 201, 'Event created as draft');
});

const list = asyncHandler(async (req, res) => {
  const { items, pagination } = await eventService.listEvents(req.user, req.query);
  paginated(res, items, pagination);
});

const getOne = asyncHandler(async (req, res) => {
  success(res, await eventService.getEventDetails(req.user, req.params.id));
});

const update = asyncHandler(async (req, res) => {
  const event = await eventService.updateEvent(req.user, req.params.id, req.body);
  success(res, event, 200, 'Event updated');
});

const publish = asyncHandler(async (req, res) => {
  const event = await eventService.publishEvent(req.user, req.params.id);
  success(res, event, 200, 'Event published');
});

const cancel = asyncHandler(async (req, res) => {
  const event = await eventService.cancelEvent(req.user, req.params.id, req.body.reason);
  success(res, event, 200, 'Event cancelled');
});

const remove = asyncHandler(async (req, res) => {
  await eventService.deleteEvent(req.user, req.params.id);
  noContent(res);
});

const uploadBanner = asyncHandler(async (req, res) => {
  const banner = await eventService.uploadBanner(req.user, req.params.id, req.file);
  success(res, banner, 200, 'Banner uploaded');
});

const weather = asyncHandler(async (req, res) => {
  success(res, await eventService.getWeather(req.user, req.params.id));
});

module.exports = {
  create,
  list,
  getOne,
  update,
  publish,
  cancel,
  remove,
  uploadBanner,
  weather,
};
