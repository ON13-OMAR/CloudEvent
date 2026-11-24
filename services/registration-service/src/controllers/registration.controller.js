const { asyncHandler, ok, created, noContent, recordAudit } = require('@cloudevents/shared');
const registrationService = require('../services/registration.service');
const checkinService = require('../services/checkin.service');
const feedbackService = require('../services/feedback.service');

const register = asyncHandler(async (req, res) => {
  const reg = await registrationService.register(req.user, req.params.id);
  await recordAudit(req, {
    action: `register_${reg.outcome}`,
    resource: reg.id,
    result: 'success',
    statusCode: 201,
  });
  return created(res, reg);
});

const listMine = asyncHandler(async (req, res) =>
  ok(res, await registrationService.listMine(req.user, req.query)),
);

const get = asyncHandler(async (req, res) =>
  ok(res, await registrationService.getRegistration(req.user, req.params.id)),
);

const cancel = asyncHandler(async (req, res) => {
  await registrationService.cancelRegistration(req.user, req.params.id);
  await recordAudit(req, {
    action: 'registration_cancel',
    resource: req.params.id,
    result: 'success',
    statusCode: 204,
  });
  return noContent(res);
});

const checkIn = asyncHandler(async (req, res) => {
  const reg = await checkinService.checkIn(req.user, req.body.ticketCode);
  await recordAudit(req, {
    action: 'checkin',
    resource: reg.id,
    result: 'success',
    statusCode: 200,
  });
  return ok(res, reg);
});

const listForEvent = asyncHandler(async (req, res) =>
  ok(res, await registrationService.listForEvent(req.user, req.params.id, req.query)),
);

const leaveFeedback = asyncHandler(async (req, res) =>
  created(res, await feedbackService.leaveFeedback(req.user, req.params.id, req.body)),
);

const listFeedback = asyncHandler(async (req, res) =>
  ok(res, await feedbackService.listFeedback(req.user, req.params.id, req.query)),
);

module.exports = {
  register,
  listMine,
  get,
  cancel,
  checkIn,
  listForEvent,
  leaveFeedback,
  listFeedback,
};
