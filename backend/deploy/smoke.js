// "npm run smoke": checks the DEPLOYED application end to end (API Gateway, Lambda, the database,
// S3, SQS, SES and EventBridge jobs). It creates temporary records and removes them afterwards.
// Results are written to docs/deployment-log.md.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
const { CLIENT, ENDPOINT, NAMES, functionName } = require('./config');
const mongoose = require('mongoose');

const { apiUrl, websiteUrl } = require('./outputs.json');

const run = crypto.randomBytes(4).toString('hex');
const password = `Smoke-${crypto.randomBytes(9).toString('hex')}1`;
const created = { users: [], venues: [], events: [] };
const results = [];

async function call(method, url, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const response = await fetch(`${apiUrl}/api${url}`, {
    method,
    headers,
    body: form || (body && JSON.stringify(body)),
  });
  const text = await response.text();
  const isJson = response.headers.get('content-type')?.includes('json');
  const json = isJson ? JSON.parse(text) : null;
  return { status: response.status, data: json?.data, text, headers: response.headers };
}

function check(name, passed, actual) {
  results.push({ name, passed, actual });
  console.log(`${passed ? 'PASS' : 'FAIL'}  ${name}  (${actual})`);
}

// Calls the API and checks the status code.
async function expect(name, status, method, url, options) {
  const response = await call(method, url, options);
  const detail = response.status === status ? '' : ` ${response.text.slice(0, 200)}`;
  check(name, response.status === status, `${response.status}${detail}`);
  return response;
}

async function signUp(label, role) {
  const response = await expect(`Sign up ${label}`, 201, 'POST', '/auth/signup', {
    body: { name: `Smoke ${label}`, email: `smoke-${run}-${label}@cloudevents.test`, password, role },
  });
  if (!response.data) throw new Error('Sign up failed, cannot continue');
  created.users.push(response.data.user._id);
  return response.data.token;
}

// Waits for the queue worker: the emails arrive a few seconds after the request.
async function emailsFor(label, count) {
  const address = `smoke-${run}-${label}@cloudevents.test`;
  let found = [];
  for (let attempt = 0; attempt < 30 && found.length < count; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const { messages = [] } = await (await fetch(`${ENDPOINT}/_aws/ses`)).json();
    found = messages.filter((m) => JSON.stringify(m.Destination).includes(address));
  }
  return found.length;
}

async function invoke(name) {
  const lambda = new LambdaClient(CLIENT);
  const result = await lambda.send(new InvokeCommand({ FunctionName: functionName(name) }));
  const output = Buffer.from(result.Payload || []).toString();
  check(`Scheduled job ${name}`, !result.FunctionError, output.slice(0, 200));
}

async function flow() {
  const organizer = await signUp('organizer', 'organizer');
  const first = await signUp('first', 'attendee');
  const second = await signUp('second', 'attendee');

  await expect('Request without a token', 401, 'GET', '/events');
  await expect('Attendee cannot create a venue', 403, 'POST', '/venues', { token: first, body: {} });
  await expect('Empty venue is rejected', 400, 'POST', '/venues', { token: organizer, body: {} });

  const venue = await expect('Create venue (Nominatim)', 201, 'POST', '/venues', {
    token: organizer,
    body: { name: `Smoke Hall ${run}`, address: 'Tahrir Square', city: 'Cairo', maxCapacity: 10 },
  });
  created.venues.push(venue.data._id);

  const date = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const event = await expect('Create draft event', 201, 'POST', '/events', {
    token: organizer,
    body: {
      title: `Smoke event ${run}`,
      category: 'workshop',
      date,
      startTime: '10:00',
      endTime: '12:00',
      venueId: venue.data._id,
      capacity: 1,
    },
  });
  const eventId = event.data._id;
  created.events.push(eventId);

  const form = new FormData();
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  form.append('banner', new Blob([png], { type: 'image/png' }), 'banner.png');
  const banner = await expect('Upload banner to S3', 200, 'POST', `/events/${eventId}/banner`, {
    token: organizer,
    form,
  });
  const image = await fetch(banner.data.bannerUrl);
  const bytes = Buffer.from(await image.arrayBuffer());
  check('Banner is downloadable and unchanged', image.ok && bytes.equals(png), image.status);

  await expect('Publish event', 200, 'PATCH', `/events/${eventId}/publish`, { token: organizer });
  await expect('Weather forecast (Open-Meteo)', 200, 'GET', `/events/${eventId}/weather`, {
    token: first,
  });

  const confirmed = await expect('Register: gets the only seat', 201, 'POST', '/registrations', {
    token: first,
    body: { eventId },
  });
  check('Status is confirmed', confirmed.data.status === 'confirmed', confirmed.data.status);
  await expect('Register twice', 409, 'POST', '/registrations', { token: first, body: { eventId } });
  const waiting = await expect('Register when full', 201, 'POST', '/registrations', {
    token: second,
    body: { eventId },
  });
  check('Status is waiting', waiting.data.status === 'waiting', waiting.data.status);

  await expect('Cancel registration', 200, 'PATCH', `/registrations/${confirmed.data._id}/cancel`, {
    token: first,
  });
  const mine = await expect('List my registrations', 200, 'GET', '/registrations/me', {
    token: second,
  });
  check('Waiting attendee was promoted', mine.data[0]?.status === 'confirmed', mine.data[0]?.status);

  const firstCount = await emailsFor('first', 2);
  check('Emails via SQS and SES: confirmation, cancellation', firstCount >= 2, `${firstCount}`);
  const secondCount = await emailsFor('second', 2);
  check('Emails via SQS and SES: waitlist, promotion', secondCount >= 2, `${secondCount}`);

  await expect('Send announcement', 202, 'POST', '/notifications/announce', {
    token: organizer,
    body: { eventId, subject: 'Smoke test', message: 'Hello from the smoke test' },
  });
  await expect('Notification history', 200, 'GET', `/notifications/event/${eventId}`, {
    token: organizer,
  });
  await expect('Event report', 200, 'GET', `/reports/event/${eventId}`, { token: organizer });
  const csv = await expect('CSV export', 200, 'GET', `/reports/event/${eventId}/csv`, {
    token: organizer,
  });
  const exportKey = csv.headers.get('x-export-key');
  check('CSV copy stored in S3', Boolean(exportKey), exportKey || 'no key');
  if (exportKey) {
    const anonymous = await fetch(`${ENDPOINT}/${NAMES.exportsBucket}/${exportKey}`);
    check('CSV copy is private', anonymous.status === 403, anonymous.status);
  }

  await invoke('event-completion');
  await invoke('notification-reminder');

  const site = await fetch(websiteUrl);
  check('Website is served from S3', site.ok, site.status);
}

// Removes only the records this run created.
async function cleanUp() {
  await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 8000 });
  const ids = (list) => list.map((id) => new mongoose.Types.ObjectId(id));
  const remove = (collection, filter) => mongoose.connection.db.collection(collection).deleteMany(filter);
  const byEvent = { eventId: { $in: ids(created.events) } };

  await remove('registrations', byEvent);
  await remove('notifications', byEvent);
  await remove('events', { _id: { $in: ids(created.events) } });
  await remove('venues', { _id: { $in: ids(created.venues) } });
  await remove('users', { _id: { $in: ids(created.users) } });
  await mongoose.disconnect();
}

function writeLog() {
  const rows = results.map(
    (r) => `| ${r.name} | ${r.passed ? 'Pass' : 'Fail'} | ${String(r.actual).replace(/\|/g, '/')} |`
  );
  const passed = results.filter((r) => r.passed).length;
  const text = [
    '# Deployed application test (Floci)',
    '',
    'Generated by `npm run smoke`.',
    '',
    `- Run: ${new Date().toISOString()}`,
    `- API: ${apiUrl}`,
    `- Result: **${passed} of ${results.length} passed**`,
    '',
    '| Check | Result | Actual |',
    '|---|---|---|',
    ...rows,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(__dirname, '..', 'docs', 'deployment-log.md'), text);
  console.log(`\n${passed} of ${results.length} passed`);
}

async function main() {
  try {
    await flow();
  } catch (err) {
    check('Test run', false, err.message);
  }
  if (created.users.length) await cleanUp();
  writeLog();
  process.exit(results.every((r) => r.passed) ? 0 : 1);
}

main();
