const { AppError } = require('../utils/AppError');

/**
 * Role gate. Must run after `authenticate`. Responds 403 when the caller's role is not allowed
 * (the error handler writes the `denied` audit record for every 403).
 * @param {...string} roles allowed roles
 */
const requireRole =
  (...roles) =>
  async (req, _res, next) => {
    if (!req.user) return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
    if (roles.includes(req.user.role)) return next();
    return next(
      new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action'),
    );
  };

module.exports = { requireRole };
