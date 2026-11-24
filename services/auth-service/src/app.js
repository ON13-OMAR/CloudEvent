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
const { authRoutes } = require('./routes/auth.routes');

/**
 * Builds the auth-service Express app (no listen). Dependencies are injectable for tests.
 * @param {{verifyToken?: Function, connectDb?: () => Promise<unknown>, origins?: string[], limits?: object}} [opts]
 */
const createApp = ({ verifyToken, connectDb = connectFromSecret, origins, limits } = {}) => {
  const app = express();
  app.set('trust proxy', 1);
  app.use(requestId, startTimer, httpLogger());
  applySecurity(app, { origins });

  app.get('/api/auth/health', (_req, res) => res.json({ status: 'ok', service: 'auth-service' }));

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
  app.use('/api/auth', authRoutes({ verifyToken, limits }));

  app.use(notFound);
  app.use(errorHandler);
  return app;
};

module.exports = { createApp };
