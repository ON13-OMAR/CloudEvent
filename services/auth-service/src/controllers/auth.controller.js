const { asyncHandler, ok, created } = require('@cloudevents/shared');
const authService = require('../services/auth.service');

const register = asyncHandler(async (req, res) =>
  created(res, await authService.register(req.body, req)),
);
const login = asyncHandler(async (req, res) => ok(res, await authService.login(req.body, req)));
const refresh = asyncHandler(async (req, res) => ok(res, await authService.refresh(req.body, req)));
const me = asyncHandler(async (req, res) => ok(res, await authService.me(req.user)));

module.exports = { register, login, refresh, me };
