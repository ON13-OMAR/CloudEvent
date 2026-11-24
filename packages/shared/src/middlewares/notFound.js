const { AppError } = require('../utils/AppError');

/** Terminal route handler: unknown paths get a JSON 404. */
const notFound = (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Resource not found'));

module.exports = { notFound };
