// Rejects malformed ids with 400 before they reach the database.
const ApiError = require('../utils/ApiError');

const OBJECT_ID = /^[a-f\d]{24}$/i;

const validateObjectId =
  (param = 'id') =>
  (req, res, next) => {
    if (!OBJECT_ID.test(req.params[param])) {
      return next(
        ApiError.badRequest('Invalid id', [
          { field: param, message: `${param} must be a 24 character hex id` },
        ])
      );
    }
    return next();
  };

module.exports = { validateObjectId, OBJECT_ID };
