const { AppError } = require('../utils/AppError');
const { logger } = require('../utils/logger');
const { recordAudit } = require('../utils/audit');

/**
 * Last middleware. Maps errors to the standard envelope
 * { error: { code, message, details }, requestId } and never leaks stacks or internals.
 */
const errorHandler = async (err, req, res, _next) => {
  let appError = err;
  if (!(err instanceof AppError)) {
    if (err.type === 'entity.too.large') {
      appError = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    } else if (err.type === 'entity.parse.failed') {
      appError = new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
    } else {
      logger.error(
        { requestId: req.id, err: { message: err.message, stack: err.stack } },
        'unhandled error',
      );
      appError = new AppError(500, 'INTERNAL_ERROR', 'Internal server error');
    }
  }
  // picked up by the request logger so CloudWatch metric filters can match on the error code
  res.locals.errorCode = appError.code;
  // Every authorization denial (role gate, ownership, self-protection) is audited in one place.
  // NO_ROLE is audited by `authenticate`, which knows the actor.
  if (appError.status === 403 && appError.code !== 'NO_ROLE') {
    await recordAudit(req, { action: 'forbidden', result: 'denied', statusCode: 403 });
  }
  res.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      ...(appError.details ? { details: appError.details } : {}),
    },
    requestId: req.id,
  });
};

module.exports = { errorHandler };
