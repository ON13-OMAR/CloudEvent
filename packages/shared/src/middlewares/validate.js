const { z } = require('zod');
const { AppError } = require('../utils/AppError');

/** zod schema for a 24-hex MongoDB ObjectId string. Malformed ids -> 400 before touching the DB. */
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

/** Trimmed single-line-ish text without HTML angle brackets (XSS-hostile input is rejected). */
const safeText = (min, max) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    .refine((v) => !/[<>]/.test(v), 'HTML is not allowed');

/**
 * Validates req.body / req.params / req.query with zod schemas and replaces them with the parsed
 * values (so unknown fields never reach business logic). Failure -> 400 VALIDATION_ERROR.
 * Use `.strict()` on body schemas so unknown fields are rejected.
 *
 * @param {{body?: z.ZodTypeAny, params?: z.ZodTypeAny, query?: z.ZodTypeAny}} schemas
 */
const validate = (schemas) => (req, _res, next) => {
  const issues = [];
  for (const part of ['params', 'query', 'body']) {
    if (!schemas[part]) continue;
    const result = schemas[part].safeParse(req[part] ?? {});
    if (result.success) {
      req[part] = result.data;
    } else {
      issues.push(
        ...result.error.issues.map((i) => ({
          in: part,
          path: i.path.join('.'),
          message: i.message,
        })),
      );
    }
  }
  if (issues.length) return next(new AppError(400, 'VALIDATION_ERROR', 'Invalid request', issues));
  return next();
};

module.exports = { validate, objectId, safeText };
