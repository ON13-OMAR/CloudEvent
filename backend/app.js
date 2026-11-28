// Builds the Express app. server.js mounts every component, each Lambda only its own.
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const mongoSanitize = require('express-mongo-sanitize');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const env = require('./config/env');
const routerGroups = require('./routes');
const notFound = require('./middlewares/notFound');
const errorHandler = require('./middlewares/errorMiddleware');
const { limitDepth } = require('./middlewares/validateMiddleware');
const ApiError = require('./utils/ApiError');
const logger = require('./utils/logger');

const ALL_COMPONENTS = Object.keys(routerGroups);

// Gives every request an id that appears in its log lines and response header.
function requestId(req, res, next) {
  const incoming = req.get('x-request-id');
  req.id = incoming && /^[\w-]{1,64}$/.test(incoming) ? incoming : crypto.randomUUID();
  res.set('X-Request-Id', req.id);
  logger.requestContext.run(req.id, next);
}

// morgan formats one line per request and hands it to the JSON logger.
const accessLog = () =>
  morgan(
    (tokens, req, res) =>
      JSON.stringify({
        requestId: req.id,
        method: tokens.method(req, res),
        // The query string is left out: it can contain names or email addresses.
        path: req.originalUrl.split('?')[0],
        status: Number(tokens.status(req, res)),
        durationMs: Number(tokens['response-time'](req, res)),
      }),
    { stream: { write: (line) => logger.info('HTTP request', JSON.parse(line)) } }
  );

// Slows down password guessing.
const authLimiter = () =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => env.isTest,
    handler: (req, res, next) =>
      next(ApiError.tooManyRequests('Too many attempts, please try again later')),
  });

function createApp({ mount = ALL_COMPONENTS } = {}) {
  const unknown = mount.filter((name) => !routerGroups[name]);
  if (unknown.length) throw new Error(`Unknown component(s): ${unknown.join(', ')}`);

  const app = express();

  app.use(requestId);
  app.use(helmet());
  app.use(cors({ origin: env.corsOrigins, exposedHeaders: ['X-Export-Key', 'Content-Disposition'] }));
  app.use(express.json({ limit: '1mb' }));
  app.use(limitDepth);
  // Removes keys starting with "$" or containing "." (NoSQL injection).
  app.use(mongoSanitize());
  app.use(accessLog());
  app.use('/api/auth', authLimiter());

  mount.forEach((name) => {
    routerGroups[name].forEach(({ path, router }) => app.use(path, router));
  });

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp, ALL_COMPONENTS };
