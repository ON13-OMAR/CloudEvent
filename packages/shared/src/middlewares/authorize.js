const { AppError } = require('../utils/AppError');
const { recordAudit } = require('../utils/audit');

/**
 * Role gate. Must run after `authenticate`. Responds 403 and writes a `denied` audit record
 * when the caller's role is not allowed.
 * @param {...string} roles allowed roles
 */
const requireRole =
  (...roles) =>
  async (req, _res, next) => {
    if (!req.user) return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
    if (roles.includes(req.user.role)) return next();
    await recordAudit(req, { action: 'authorize', result: 'denied', statusCode: 403 });
    return next(
      new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action'),
    );
  };

module.exports = { requireRole };
