const rateLimit = require('express-rate-limit');
const { AppError } = require('../utils/AppError');
const { recordAudit } = require('../utils/audit');

/**
 * Builds a limiter that answers 429 RATE_LIMITED and writes a `denied` audit record.
 * Note: the store is in-memory per Lambda container (documented limitation; production would
 * use API Gateway usage plans / WAF or a shared store).
 */
const build = ({ windowMs, limit, action, keyGenerator }) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    validate: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    handler: async (req, _res, next) => {
      await recordAudit(req, { action, result: 'denied', statusCode: 429 });
      next(new AppError(429, 'RATE_LIMITED', 'Too many requests, please try again later'));
    },
  });

const emailOf = (req) => String(req.body?.email || '').toLowerCase();

/** Login: 5 attempts / 15 min per IP + email. */
const loginLimiter = (opts = {}) =>
  build({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    action: 'login_rate_limited',
    keyGenerator: (req) => `${req.ip}|${emailOf(req)}`,
    ...opts,
  });

/** Registration: 10 / hour per IP. */
const registerLimiter = (opts = {}) =>
  build({ windowMs: 60 * 60 * 1000, limit: 10, action: 'register_rate_limited', ...opts });

/** Generic write endpoints: 60 / minute per user (or IP when anonymous). */
const writeLimiter = (opts = {}) =>
  build({
    windowMs: 60 * 1000,
    limit: 60,
    action: 'write_rate_limited',
    keyGenerator: (req) => req.user?.sub || req.ip,
    ...opts,
  });

/** Announcements: 10 / hour per user (the business rule of 3 per event / 24h is enforced in the service). */
const announcementLimiter = (opts = {}) =>
  build({
    windowMs: 60 * 60 * 1000,
    limit: 10,
    action: 'announcement_rate_limited',
    keyGenerator: (req) => req.user?.sub || req.ip,
    ...opts,
  });

module.exports = { loginLimiter, registerLimiter, writeLimiter, announcementLimiter };
