const registrationService = require('../services/registrationService');
const asyncHandler = require('../utils/asyncHandler');
const { success, paginated } = require('../utils/response');

const create = asyncHandler(async (req, res) => {
  const registration = await registrationService.register(req.user, req.body.eventId);
  const message =
    registration.status === 'waiting'
      ? 'The event is full: you are on the waitlist'
      : 'Registration confirmed';
  success(res, registration, 201, message);
});

const listMine = asyncHandler(async (req, res) => {
  const { items, pagination } = await registrationService.listMine(req.user, req.query);
  paginated(res, items, pagination);
});

const listForEvent = asyncHandler(async (req, res) => {
  const { items, pagination } = await registrationService.listForEvent(
    req.user,
    req.params.eventId,
    req.query
  );
  paginated(res, items, pagination);
});

const waitlist = asyncHandler(async (req, res) => {
  success(res, await registrationService.getWaitlist(req.user, req.params.eventId));
});

const getByTicket = asyncHandler(async (req, res) => {
  success(res, await registrationService.getByTicket(req.user, req.params.ticketCode));
});

const cancel = asyncHandler(async (req, res) => {
  const registration = await registrationService.cancelRegistration(req.user, req.params.id);
  success(res, registration, 200, 'Registration cancelled');
});

const checkIn = asyncHandler(async (req, res) => {
  const registration = await registrationService.checkIn(req.user, req.params.id);
  success(res, registration, 200, 'Checked in');
});

module.exports = { create, listMine, listForEvent, waitlist, getByTicket, cancel, checkIn };
