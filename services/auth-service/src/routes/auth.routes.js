const express = require('express');
const { validate, loginLimiter, registerLimiter, authenticate } = require('@cloudevents/shared');
const controller = require('../controllers/auth.controller');
const { registerBody, loginBody, refreshBody } = require('../validators/auth.validator');

/**
 * @param {{verifyToken?: Function, limits?: object}} [opts] verifier override and limiter overrides (tests)
 */
const authRoutes = ({ verifyToken, limits = {} } = {}) => {
  const router = express.Router();
  router.post(
    '/register',
    registerLimiter(limits.register),
    validate({ body: registerBody }),
    controller.register,
  );
  router.post(
    '/login',
    loginLimiter(limits.login),
    validate({ body: loginBody }),
    controller.login,
  );
  router.post('/refresh', validate({ body: refreshBody }), controller.refresh);
  router.get('/me', authenticate({ verifyToken }), controller.me);
  return router;
};

module.exports = { authRoutes };
