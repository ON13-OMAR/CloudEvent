// validate(schema, source): sanitises strings against XSS, validates with Joi and
// replaces req[source] with the cleaned value (unknown keys are removed).
const { FilterXSS } = require('xss');
const ApiError = require('../utils/ApiError');

// No HTML tag is allowed in any field; the content of <script>/<style> is dropped too.
const xssFilter = new FilterXSS({
  whiteList: {},
  stripIgnoreTag: true,
  stripIgnoreTagBody: ['script', 'style'],
});

// Passwords are hashed, never displayed, so they must not be altered.
const RAW_KEYS = new Set(['password']);

function sanitize(value) {
  if (typeof value === 'string') return xssFilter.process(value);
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [key, RAW_KEYS.has(key) ? v : sanitize(v)])
    );
  }
  return value;
}

// The sanitisers walk bodies recursively, so absurdly nested JSON is refused first.
// (Written with an explicit stack so that this check itself cannot overflow.)
const MAX_DEPTH = 10;

function limitDepth(req, res, next) {
  const pending = [[req.body, 1]];
  while (pending.length) {
    const [value, depth] = pending.pop();
    if (value && typeof value === 'object') {
      if (depth > MAX_DEPTH) {
        return next(ApiError.badRequest('The request body is nested too deeply'));
      }
      Object.values(value).forEach((child) => pending.push([child, depth + 1]));
    }
  }
  return next();
}

const validate =
  (schema, source = 'body') =>
  (req, res, next) => {
    // A request without a body is validated as an empty object.
    const input = sanitize(req[source] === undefined ? {} : req[source]);
    const { error, value } = schema.validate(input, {
      abortEarly: false,
      stripUnknown: true,
      convert: true,
      errors: { wrap: { label: false } },
    });

    if (error) {
      const errors = error.details.map((d) => ({
        field: d.path.join('.') || source,
        message: d.message,
      }));
      return next(ApiError.badRequest('Validation failed', errors));
    }

    req[source] = value;
    return next();
  };

module.exports = { validate, sanitize, limitDepth };
