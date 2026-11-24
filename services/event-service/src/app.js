const express = require('express');
const {
  requestId,
  startTimer,
  httpLogger,
  applySecurity,
  notFound,
  errorHandler,
  connectFromSecret,
  AppError,
  asyncHandler,
} = require('@cloudevents/shared');
const { apiRoutes } = require('./routes');

/**
 * Builds the event-service Express app (no listen). Dependencies are injectable for tests.
 * @param {{verifyToken?: Function, connectDb?: () => Promise<unknown>, origins?: string[], limits?: object}} [opts]
 */
const createApp = ({ verifyToken, connectDb = connectFromSecret, origins, limits } = {}) => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(requestId, startTimer, httpLogger());
  applySecurity(app, { origins });

  app.get('/api/health/events', (_req, res) =>
    res.json({ status: 'ok', service: 'event-service' }),
  );

  app.use(
    asyncHandler(async (_req, _res, next) => {
      try {
        await connectDb();
      } catch {
        throw new AppError(503, 'DB_UNAVAILABLE', 'Database is temporarily unavailable');
      }
      next();
    }),
  );
  app.use('/api', apiRoutes({ verifyToken, limits }));

  app.use(notFound);
  app.use(errorHandler);
  return app;
};

module.exports = { createApp };
