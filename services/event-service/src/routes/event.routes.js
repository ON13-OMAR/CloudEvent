const express = require('express');
const { validate, requireRole, writeLimiter, ROLES } = require('@cloudevents/shared');
const controller = require('../controllers/event.controller');
const { requireEventOwner } = require('../middlewares/eventOwnership');
const {
  eventBody,
  eventParams,
  statusBody,
  eventListQuery,
  uploadUrlBody,
  confirmBannerBody,
} = require('../validators/event.validator');

/**
 * Mounted behind `authenticate`. Chain: role -> rate limit -> validate -> ownership -> controller.
 */
const eventRoutes = ({ limits = {} } = {}) => {
  const router = express.Router();
  const staff = requireRole(ROLES.ORGANIZER, ROLES.ADMIN);
  const write = writeLimiter(limits.write);

  router.get('/', validate({ query: eventListQuery }), controller.list);
  router.post('/', staff, write, validate({ body: eventBody }), controller.create);
  // must be registered before '/:id'
  router.get('/mine', staff, validate({ query: eventListQuery }), controller.mine);

  router.get('/:id', validate({ params: eventParams }), controller.get);
  router.put(
    '/:id',
    staff,
    write,
    validate({ params: eventParams, body: eventBody }),
    requireEventOwner,
    controller.update,
  );
  router.delete(
    '/:id',
    staff,
    write,
    validate({ params: eventParams }),
    requireEventOwner,
    controller.remove,
  );
  router.patch(
    '/:id/status',
    staff,
    write,
    validate({ params: eventParams, body: statusBody }),
    requireEventOwner,
    controller.changeStatus,
  );
  router.post(
    '/:id/banner/upload-url',
    staff,
    write,
    validate({ params: eventParams, body: uploadUrlBody }),
    requireEventOwner,
    controller.uploadUrl,
  );
  router.patch(
    '/:id/banner',
    staff,
    write,
    validate({ params: eventParams, body: confirmBannerBody }),
    requireEventOwner,
    controller.confirmBanner,
  );
  router.get('/:id/weather', validate({ params: eventParams }), controller.weather);
  return router;
};

module.exports = { eventRoutes };
