const pino = require('pino');

/** Paths whose values must never reach the logs. */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'headers.authorization',
  'headers.cookie',
  'authorization',
  'cookie',
  'password',
  'token',
  'accessToken',
  'refreshToken',
  'idToken',
  '*.password',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.idToken',
  '*.secret',
  '*.authorization',
];

/**
 * Builds a JSON pino logger tagged with the service name.
 * @param {string} [service] service name added to every line
 */
const createLogger = (service = process.env.SERVICE_NAME || 'cloudevents') =>
  pino({
    level: process.env.LOG_LEVEL || (process.env.NODE_ENV === 'test' ? 'silent' : 'info'),
    base: { service },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    formatters: { level: (label) => ({ level: label }) },
  });

const logger = createLogger();

module.exports = { logger, createLogger, REDACT_PATHS };
