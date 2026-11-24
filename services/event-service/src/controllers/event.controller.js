const { asyncHandler, ok, created, noContent, recordAudit } = require('@cloudevents/shared');
const eventService = require('../services/event.service');
const bannerService = require('../services/banner.service');

const create = asyncHandler(async (req, res) => {
  const event = await eventService.createEvent(req.user, req.body);
  await recordAudit(req, {
    action: 'event_create',
    resource: event.id,
    result: 'success',
    statusCode: 201,
  });
  return created(res, event);
});

const list = asyncHandler(async (req, res) =>
  ok(res, await eventService.listEvents(req.user, req.query)),
);

const mine = asyncHandler(async (req, res) =>
  ok(res, await eventService.listEvents(req.user, req.query, { mineOnly: true })),
);

const get = asyncHandler(async (req, res) =>
  ok(res, await eventService.getEvent(req.user, req.params.id)),
);

const update = asyncHandler(async (req, res) =>
  ok(res, await eventService.updateEvent(req.event, req.body)),
);

const changeStatus = asyncHandler(async (req, res) => {
  const previous = req.event.status;
  const event = await eventService.changeStatus(req.event, req.body.status);
  await recordAudit(req, {
    action: `event_status_${previous}_to_${event.status}`,
    resource: event.id,
    result: 'success',
    statusCode: 200,
  });
  return ok(res, event);
});

const remove = asyncHandler(async (req, res) => {
  await eventService.deleteEvent(req.event);
  return noContent(res);
});

const uploadUrl = asyncHandler(async (req, res) =>
  ok(res, await bannerService.createUploadUrl(req.event, req.body.contentType)),
);

const confirmBanner = asyncHandler(async (req, res) => {
  const key = await bannerService.confirmBanner(req.event, req.body.key);
  return ok(res, await eventService.setBanner(req.event, key));
});

const weather = asyncHandler(async (req, res) =>
  ok(res, await eventService.getEventWeather(req.user, req.params.id)),
);

module.exports = {
  create,
  list,
  mine,
  get,
  update,
  changeStatus,
  remove,
  uploadUrl,
  confirmBanner,
  weather,
};
