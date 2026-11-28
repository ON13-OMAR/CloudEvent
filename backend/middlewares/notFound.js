// Reached only when no route matched.
const ApiError = require('../utils/ApiError');

module.exports = (req, res, next) => {
  next(ApiError.notFound(`Route not found: ${req.method} ${req.path}`));
};
