// Names and settings of everything that is deployed to Floci.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const REGION = 'us-east-1';
const ACCOUNT = '000000000000';
const APP = 'cloudevents';

// The address of Floci from this computer, and from inside a Lambda container.
const ENDPOINT = 'http://localhost:4566';
const INTERNAL_ENDPOINT = 'http://floci:4566';

const NAMES = {
  bannersBucket: `${APP}-banners`,
  exportsBucket: `${APP}-exports`,
  webBucket: `${APP}-web`,
  queue: `${APP}-notifications`,
  deadLetterQueue: `${APP}-notifications-dlq`,
  api: APP,
  stage: 'dev',
  sender: 'no-reply@cloudevents.example',
};

// Set on a public server, e.g. https://name.region.cloudapp.azure.com. Empty on your own computer.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/[/]+$/, '');

const WEBSITE_URL = PUBLIC_URL || `http://${NAMES.webBucket}.s3-website.localhost.floci.io:4566`;

// "floci" is the emulator's built-in administrator. The Lambdas never use it.
const CLIENT = {
  region: REGION,
  endpoint: ENDPOINT,
  credentials: { accessKeyId: 'floci', secretAccessKey: 'floci' },
};

const arn = (service, resource) => `arn:aws:${service}:${REGION}:${ACCOUNT}:${resource}`;

// Permissions, one function per kind. Each Lambda gets only the ones it needs.
const allow = (actions, resource) => ({ Effect: 'Allow', Action: actions, Resource: resource });
const can = {
  uploadBanners: allow(['s3:PutObject'], `arn:aws:s3:::${NAMES.bannersBucket}/*`),
  saveExports: allow(['s3:PutObject'], `arn:aws:s3:::${NAMES.exportsBucket}/*`),
  publishToQueue: allow(['sqs:SendMessage'], arn('sqs', NAMES.queue)),
  consumeQueue: allow(
    ['sqs:ReceiveMessage', 'sqs:DeleteMessage', 'sqs:GetQueueAttributes'],
    arn('sqs', NAMES.queue)
  ),
  // Floci only matches SES permissions against "*".
  sendEmail: allow(['ses:SendEmail'], '*'),
};

// One entry per Lambda function. "component" says who owns it.
const FUNCTIONS = [
  { name: 'auth', component: 'Auth', entry: 'lambda/auth.js', permissions: [] },
  {
    name: 'event',
    component: 'Event',
    entry: 'lambda/event.js',
    // Also emails attendees and publishes waitlist promotions when an event changes.
    permissions: [can.uploadBanners, can.sendEmail, can.publishToQueue],
  },
  {
    name: 'event-completion',
    component: 'Event',
    entry: 'lambda/completionJob.js',
    permissions: [],
    schedule: 'rate(1 hour)',
  },
  {
    name: 'registration',
    component: 'Registration',
    entry: 'lambda/registration.js',
    permissions: [can.publishToQueue],
  },
  {
    name: 'notification',
    component: 'Notification',
    entry: 'lambda/notification.js',
    permissions: [can.sendEmail, can.saveExports],
  },
  {
    name: 'notification-worker',
    component: 'Notification',
    entry: 'lambda/notificationWorker.js',
    permissions: [can.consumeQueue, can.sendEmail],
    readsQueue: true,
  },
  {
    name: 'notification-reminder',
    component: 'Notification',
    entry: 'lambda/reminderJob.js',
    permissions: [can.sendEmail],
    schedule: 'rate(1 hour)',
  },
];

// API Gateway: which function answers which part of /api.
const ROUTES = {
  auth: 'auth',
  users: 'auth',
  venues: 'event',
  events: 'event',
  registrations: 'registration',
  feedback: 'registration',
  notifications: 'notification',
  reports: 'notification',
};

const functionName = (name) => `${APP}-${name}`;

// Environment variables of the Lambdas. Secrets are read from backend/.env at deploy time,
// so they are never written in the code or committed.
function lambdaEnvironment() {
  const { MONGO_URI, JWT_SECRET } = process.env;
  if (!MONGO_URI || !JWT_SECRET) {
    throw new Error('Set MONGO_URI and JWT_SECRET in backend/.env first');
  }
  if (/localhost|127\.0\.0\.1/.test(MONGO_URI)) {
    throw new Error('MONGO_URI must be a database the Lambdas can reach (e.g. MongoDB Atlas)');
  }

  const optional = ['JWT_EXPIRES_IN', 'APP_TIMEZONE', 'NOMINATIM_USER_AGENT', 'ALLOW_CHECKIN_ANY_DAY'];
  return {
    NODE_ENV: 'production',
    MONGO_URI,
    JWT_SECRET,
    CORS_ORIGIN: PUBLIC_URL || `${WEBSITE_URL},http://localhost:5173`,
    AWS_ENDPOINT_URL: INTERNAL_ENDPOINT,
    AWS_PUBLIC_ENDPOINT_URL: PUBLIC_URL || ENDPOINT,
    S3_BUCKET_BANNERS: NAMES.bannersBucket,
    S3_BUCKET_EXPORTS: NAMES.exportsBucket,
    QUEUE_MODE: 'sqs',
    SQS_QUEUE_URL: `${INTERNAL_ENDPOINT}/${ACCOUNT}/${NAMES.queue}`,
    EMAIL_TRANSPORT: 'ses',
    EMAIL_FROM: NAMES.sender,
    ENABLE_CLOUDWATCH_METRICS: 'true',
    ...Object.fromEntries(
      optional.filter((key) => process.env[key]).map((key) => [key, process.env[key]])
    ),
  };
}

module.exports = {
  REGION,
  ACCOUNT,
  APP,
  ENDPOINT,
  NAMES,
  PUBLIC_URL,
  WEBSITE_URL,
  CLIENT,
  FUNCTIONS,
  ROUTES,
  arn,
  functionName,
  lambdaEnvironment,
};
