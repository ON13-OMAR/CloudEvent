// Reads and validates environment variables once. Fails fast with a readable message.
const path = require('path');
const Joi = require('joi');

// Tests set their own variables, so a developer's .env never changes test results.
if (process.env.NODE_ENV !== 'test') {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
}

const flag = Joi.boolean().default(false);
const text = (fallback) => Joi.string().trim().empty('').default(fallback);

const isTimeZone = (value, helpers) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return value;
  } catch {
    return helpers.error('any.invalid');
  }
};

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().default(4000),
  MONGO_URI: Joi.string().pattern(/^mongodb(\+srv)?:\/\//).required(),
  JWT_SECRET: Joi.string().min(16).required(),
  JWT_EXPIRES_IN: text('1d'),
  CORS_ORIGIN: text('http://localhost:5173'),
  APP_TIMEZONE: text('Africa/Cairo').custom(isTimeZone),
  AWS_REGION: text('us-east-1'),
  AWS_ENDPOINT_URL: Joi.string().uri().empty('').default(null),
  // Only needed when browsers reach the emulator on another address than the code does.
  AWS_PUBLIC_ENDPOINT_URL: Joi.string().uri().empty('').default(null),
  AWS_ACCESS_KEY_ID: text('test'),
  AWS_SECRET_ACCESS_KEY: text('test'),
  S3_BUCKET_BANNERS: text('cloudevents-banners'),
  S3_BUCKET_EXPORTS: text('cloudevents-exports'),
  QUEUE_MODE: Joi.string().valid('direct', 'sqs').empty('').default('direct'),
  SQS_QUEUE_URL: Joi.string().uri().empty('').default(null).when('QUEUE_MODE', {
    is: 'sqs',
    then: Joi.string().uri().required(),
  }),
  EMAIL_TRANSPORT: Joi.string()
    .valid('console', 'ses')
    .empty('')
    .default((parent) => (parent.NODE_ENV === 'production' ? 'ses' : 'console')),
  EMAIL_FROM: Joi.string().empty('').default('no-reply@example.com'),
  NOMINATIM_BASE_URL: text('https://nominatim.openstreetmap.org'),
  NOMINATIM_USER_AGENT: text('CloudEvents-UniversityProject/1.0'),
  OPEN_METEO_BASE_URL: text('https://api.open-meteo.com'),
  ALLOW_CHECKIN_ANY_DAY: flag,
  ENABLE_CLOUDWATCH_METRICS: flag,
  SEED_ADMIN_EMAIL: Joi.string().empty(''),
  SEED_ADMIN_PASSWORD: Joi.string().empty(''),
  SEED_DEMO_PASSWORD: Joi.string().empty(''),
}).unknown(true);

// Turns a raw process.env-like object into the config object used by the app.
function loadEnv(source) {
  const { error, value } = schema.validate(source, { abortEarly: false });
  if (error) {
    const problems = error.details.map((d) => `  - ${d.message}`).join('\n');
    throw new Error(
      `Invalid environment configuration:\n${problems}\nCheck backend/.env (see .env.example).`
    );
  }

  return {
    nodeEnv: value.NODE_ENV,
    isTest: value.NODE_ENV === 'test',
    port: value.PORT,
    mongoUri: value.MONGO_URI,
    jwtSecret: value.JWT_SECRET,
    jwtExpiresIn: value.JWT_EXPIRES_IN,
    corsOrigins: value.CORS_ORIGIN.split(',').map((o) => o.trim()),
    timeZone: value.APP_TIMEZONE,
    aws: {
      region: value.AWS_REGION,
      endpointUrl: value.AWS_ENDPOINT_URL,
      publicEndpointUrl: value.AWS_PUBLIC_ENDPOINT_URL,
      accessKeyId: value.AWS_ACCESS_KEY_ID,
      secretAccessKey: value.AWS_SECRET_ACCESS_KEY,
    },
    s3: { bannersBucket: value.S3_BUCKET_BANNERS, exportsBucket: value.S3_BUCKET_EXPORTS },
    queueMode: value.QUEUE_MODE,
    sqsQueueUrl: value.SQS_QUEUE_URL,
    emailTransport: value.EMAIL_TRANSPORT,
    emailFrom: value.EMAIL_FROM,
    nominatim: {
      baseUrl: value.NOMINATIM_BASE_URL,
      userAgent: value.NOMINATIM_USER_AGENT,
      // Nominatim's usage policy allows at most one request per second.
      minIntervalMs: value.NODE_ENV === 'test' ? 0 : 1000,
    },
    openMeteoBaseUrl: value.OPEN_METEO_BASE_URL,
    allowCheckinAnyDay: value.ALLOW_CHECKIN_ANY_DAY,
    enableCloudwatchMetrics: value.ENABLE_CLOUDWATCH_METRICS,
    seed: {
      adminEmail: value.SEED_ADMIN_EMAIL,
      adminPassword: value.SEED_ADMIN_PASSWORD,
      demoPassword: value.SEED_DEMO_PASSWORD || value.SEED_ADMIN_PASSWORD,
    },
  };
}

module.exports = loadEnv(process.env);
module.exports.loadEnv = loadEnv;
