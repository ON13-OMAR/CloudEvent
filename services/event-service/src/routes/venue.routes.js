const express = require('express');
const { validate, requireRole, writeLimiter, ROLES } = require('@cloudevents/shared');
const controller = require('../controllers/venue.controller');
const { venueBody, venueParams, venueListQuery } = require('../validators/venue.validator');

/** Mounted behind `authenticate`. Role checks here; creator/admin ownership is enforced in venue.service. */
const venueRoutes = ({ limits = {} } = {}) => {
  const router = express.Router();
  const staff = requireRole(ROLES.ORGANIZER, ROLES.ADMIN);

  router.post(
    '/',
    staff,
    writeLimiter(limits.write),
    validate({ body: venueBody }),
    controller.create,
  );
  router.get('/', validate({ query: venueListQuery }), controller.list);
  router.get('/:id', validate({ params: venueParams }), controller.get);
  router.put(
    '/:id',
    staff,
    writeLimiter(limits.write),
    validate({ params: venueParams, body: venueBody }),
    controller.update,
  );
  router.delete(
    '/:id',
    staff,
    writeLimiter(limits.write),
    validate({ params: venueParams }),
    controller.remove,
  );
  return router;
};

module.exports = { venueRoutes };
