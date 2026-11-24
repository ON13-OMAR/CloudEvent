const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const mongoSanitize = require('express-mongo-sanitize');
const hpp = require('hpp');
const { corsOrigins } = require('../config/env');

/**
 * Applies the baseline security middleware: helmet headers, strict CORS allowlist, 100 kb JSON body
 * limit, NoSQL-operator stripping ($ and . keys) and HTTP parameter pollution protection.
 *
 * @param {import('express').Express} app
 * @param {{origins?: string[]}} [opts] override the CORS allowlist (tests)
 */
const applySecurity = (app, { origins } = {}) => {
  const allowed = origins || corsOrigins();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || allowed.includes(origin)),
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id'],
      maxAge: 600,
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(mongoSanitize());
  app.use(hpp());
};

module.exports = { applySecurity };
