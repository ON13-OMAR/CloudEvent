const express = require('express');
const {
  authenticate,
  requireRole,
  validate,
  writeLimiter,
  paginationQuery,
  ROLES,
} = require('@cloudevents/shared');
const { z } = require('zod');
const controller = require('../controllers/registration.controller');
const {
  idParams,
  myListQuery,
  eventListQuery,
  checkinBody,
  feedbackBody,
} = require('../validators/registration.validator');

/**
 * All registration-service routes (mounted at /api). Chain: authenticate -> role -> limiter ->
 * validate -> controller. By-id ownership checks live in the services.
 * @param {{verifyToken?: Function, limits?: object}} [opts]
 */
const apiRoutes = ({ verifyToken, limits = {} } = {}) => {
  const router = express.Router();
  const attendee = requireRole(ROLES.ATTENDEE);
  const staff = requireRole(ROLES.ORGANIZER, ROLES.ADMIN);
  const write = writeLimiter(limits.write);
  router.use(authenticate({ verifyToken }));

  // registrations of an event
  router.post(
    '/events/:id/registrations',
    attendee,
    write,
    validate({ params: idParams }),
    controller.register,
  );
  router.get(
    '/events/:id/registrations',
    staff,
    validate({ params: idParams, query: eventListQuery }),
    controller.listForEvent,
  );

  // feedback
  router.post(
    '/events/:id/feedback',
    attendee,
    write,
    validate({ params: idParams, body: feedbackBody }),
    controller.leaveFeedback,
  );
  router.get(
    '/events/:id/feedback',
    staff,
    validate({ params: idParams, query: z.object(paginationQuery) }),
    controller.listFeedback,
  );

  // tickets (static paths before /:id)
  router.get('/registrations/me', attendee, validate({ query: myListQuery }), controller.listMine);
  router.patch(
    '/registrations/checkin',
    staff,
    write,
    validate({ body: checkinBody }),
    controller.checkIn,
  );
  router.get('/registrations/:id', validate({ params: idParams }), controller.get);
  router.delete(
    '/registrations/:id',
    requireRole(ROLES.ATTENDEE, ROLES.ADMIN),
    write,
    validate({ params: idParams }),
    controller.cancel,
  );
  return router;
};

module.exports = { apiRoutes };
