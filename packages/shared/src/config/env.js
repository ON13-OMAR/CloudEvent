const { z } = require('zod');

const schema = z.object({
  SERVICE_NAME: z.string().default('cloudevents'),
  AWS_REGION: z.string().default('us-east-1'),
  AWS_ENDPOINT_URL: z.string().url().optional(),
  COGNITO_USER_POOL_ID: z.string().min(1).optional(),
  COGNITO_CLIENT_ID: z.string().min(1).optional(),
  /** Issuer expected in JWTs. On Floci this is http://floci:4566/<poolId>. */
  COGNITO_ISSUER: z.string().url().optional(),
  COGNITO_JWKS_URL: z.string().url().optional(),
  MONGO_URI_SECRET_NAME: z.string().default('cloudevents/mongo-uri'),
  OPENWEATHER_SECRET_NAME: z.string().default('cloudevents/openweather-key'),
  AUDIT_TABLE: z.string().default('cloudevents-AuditLog'),
  NOTIFICATIONS_TABLE: z.string().default('cloudevents-Notifications'),
  SQS_QUEUE_URL: z.string().optional(),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
});

let cached;

/**
 * Reads and validates environment variables once per cold start.
 * @param {string[]} [required] keys that must be present for the calling service
 * @returns {object} validated configuration (never contains secret values; only secret NAMES)
 */
const getEnv = (required = []) => {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      const keys = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
      throw new Error(`Invalid environment configuration: ${keys}`);
    }
    cached = parsed.data;
  }
  const missing = required.filter((k) => !cached[k]);
  if (missing.length)
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  return cached;
};

/** Test helper: forget the cached configuration. */
const resetEnv = () => {
  cached = undefined;
};

/** @returns {string[]} CORS allowlist */
const corsOrigins = () =>
  getEnv()
    .CORS_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

module.exports = { getEnv, resetEnv, corsOrigins };
