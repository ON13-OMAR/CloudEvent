const pinoHttp = require('pino-http');
const { logger: defaultLogger } = require('../utils/logger');

/**
 * One JSON line per request: {level, time, requestId, service, userId, method, path, status, latencyMs, msg}.
 * Authorization headers and bodies are never logged.
 * @param {import('pino').Logger} [logger]
 */
const requestFields = (req, res) => ({
  requestId: req.id,
  userId: req.user?.sub,
  method: req.method,
  path: (req.originalUrl || req.url).split('?')[0],
  status: res.statusCode,
  errorCode: res.locals?.errorCode,
  latencyMs: Date.now() - (req.startedAt || Date.now()),
});

const httpLogger = (logger = defaultLogger) =>
  pinoHttp({
    logger,
    genReqId: (req) => req.id,
    serializers: { req: () => undefined, res: () => undefined },
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) return 'error';
      return res.statusCode >= 400 ? 'warn' : 'info';
    },
    customSuccessMessage: () => 'request completed',
    customErrorMessage: () => 'request failed',
    // Built once per request when the response finishes (userId is only known after authenticate).
    customSuccessObject: (req, res) => requestFields(req, res),
    customErrorObject: (req, res, err) => ({ ...requestFields(req, res), err: err?.message }),
    // pino-http would otherwise add its own `responseTime`/`req.id` keys
    customAttributeKeys: { responseTime: 'responseTimeMs' },
  });

/** Records the start time so latencyMs can be computed. Mount before httpLogger. */
const startTimer = (req, _res, next) => {
  req.startedAt = Date.now();
  next();
};

module.exports = { httpLogger, startTimer };
