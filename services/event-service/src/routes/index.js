const express = require('express');
const { authenticate } = require('@cloudevents/shared');
const { eventRoutes } = require('./event.routes');
const { venueRoutes } = require('./venue.routes');

/**
 * All event-service routes. Every route requires a valid Cognito JWT.
 * @param {{verifyToken?: Function, limits?: object}} [opts]
 */
const apiRoutes = ({ verifyToken, limits } = {}) => {
  const router = express.Router();
  router.use(authenticate({ verifyToken }));
  router.use('/events', eventRoutes({ limits }));
  router.use('/venues', venueRoutes({ limits }));
  return router;
};

module.exports = { apiRoutes };
