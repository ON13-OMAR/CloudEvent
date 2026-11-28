// authorizeRoles('admin', 'organizer') -> 403 for any other role. Use after protect.
const ApiError = require('../utils/ApiError');

const authorizeRoles =
  (...roles) =>
  (req, res, next) => {
    if (!req.user) return next(ApiError.unauthorized());
    if (!roles.includes(req.user.role)) {
      return next(ApiError.forbidden(`This action requires one of these roles: ${roles.join(', ')}`));
    }
    return next();
  };

module.exports = { authorizeRoles };
