// Turns every error into the standard JSON error response.
// Stack traces are written to the log only and never sent to the client.
const logger = require('../utils/logger');

// Maps known error types to { status, message, errors }.
function describe(err) {
  if (err.name === 'ApiError') {
    return { status: err.status, message: err.message, errors: err.errors };
  }
  if (err.name === 'ValidationError' && err.errors) {
    const errors = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
    return { status: 400, message: 'Validation failed', errors };
  }
  if (err.name === 'CastError') {
    return {
      status: 400,
      message: 'Invalid value',
      errors: [{ field: err.path, message: `invalid ${err.path}` }],
    };
  }
  // MongoDB duplicate key: a unique index rejected the write.
  if (err.code === 11000) {
    const errors = Object.keys(err.keyPattern || {}).map((field) => ({
      field,
      message: `${field} already exists`,
    }));
    return { status: 409, message: 'Duplicate value', errors };
  }
  if (err.name === 'MulterError') {
    const status = err.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return { status, message: err.message };
  }
  if (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError') {
    return { status: 401, message: 'Invalid or expired token' };
  }
  // Errors raised by express.json().
  if (err.type === 'entity.parse.failed') return { status: 400, message: 'Malformed JSON body' };
  if (err.type === 'entity.too.large') return { status: 413, message: 'Request body is too large' };
  // Other client errors raised by Express itself (e.g. a badly encoded URL).
  if (err.status >= 400 && err.status < 500) return { status: err.status, message: 'Bad request' };

  return { status: 500, message: 'Internal server error' };
}

// Express recognises an error handler by its four parameters.
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const { status, message, errors } = describe(err);

  if (status >= 500) {
    logger.error(err.message, { status, path: req.path, stack: err.stack });
  }

  if (res.headersSent) return res.end();

  const body = { success: false, message };
  if (errors) body.errors = errors;
  return res.status(status).json(body);
}

module.exports = errorHandler;
