// protect: requires "Authorization: Bearer <token>" and puts the current user on req.user.
const authService = require('../services/authService');
const ApiError = require('../utils/ApiError');
const asyncHandler = require('../utils/asyncHandler');

const protect = asyncHandler(async (req, res, next) => {
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token) throw ApiError.unauthorized('Missing Bearer token');

  // 401 for a bad or expired token, 403 for a disabled account.
  req.user = await authService.authenticate(token);
  next();
});

module.exports = { protect };
