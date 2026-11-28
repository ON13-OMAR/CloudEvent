// HTTP only: read the request, call the service, send the response.
const authService = require('../services/authService');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

const signup = asyncHandler(async (req, res) => {
  const result = await authService.signup(req.body);
  success(res, result, 201, 'Account created');
});

const login = asyncHandler(async (req, res) => {
  const result = await authService.login(req.body);
  success(res, result, 200, 'Logged in');
});

const me = asyncHandler(async (req, res) => success(res, req.user));

module.exports = { signup, login, me };
