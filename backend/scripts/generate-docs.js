// "npm run docs": writes docs/api-tables.md and docs/postman_collection.json.
// Request fields and validations are read from the Joi schemas, so they cannot drift,
// and the script fails if a route exists without an entry here (or the other way round).
const fs = require('fs');
const path = require('path');

// Only needed so the app's modules can be loaded; nothing connects to anything.
process.env.MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/cloudevents';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'docs-generation-only-secret';

const routerGroups = require('../routes');
const auth = require('../validators/authValidator');
const users = require('../validators/userValidator');
const venues = require('../validators/venueValidator');
const events = require('../validators/eventValidator');
const registrations = require('../validators/registrationValidator');
const feedback = require('../validators/feedbackValidator');
const notifications = require('../validators/notificationValidator');

const DOCS = path.join(__dirname, '..', 'docs');

const ANY = 'any logged-in';
const MANAGER = 'organizer (own), admin';

const eventExample = {
  title: 'Robotics Day',
  description: 'Hands-on robotics talks and demos',
  category: 'academic',
  date: '{{eventDate}}',
  startTime: '10:00',
  endTime: '12:00',
  venueId: '{{venueId}}',
  capacity: 50,
};

// ok: success response. errors: possible error codes besides 500.
const COMPONENTS = [
  {
    name: 'Auth and Users (shared)',
    endpoints: [
      { name: 'Sign up', method: 'POST', path: '/api/auth/signup', roles: 'public', body: auth.signup, example: { name: 'New User', email: 'new.user{{$timestamp}}@example.com', password: 'ChangeMe123', role: 'attendee' }, saves: { userId: 'data.user._id' }, ok: '201 {user, token}', errors: '400, 409, 429', rules: 'role "admin" is rejected' },
      { name: 'Log in', method: 'POST', path: '/api/auth/login', roles: 'public', body: auth.login, ok: '200 {user, token}', errors: '400, 401, 403, 429', rules: '403 for a disabled account' },
      { name: 'Current user', method: 'GET', path: '/api/auth/me', roles: ANY, ok: '200 {id, name, email, role}', errors: '401, 403, 429' },
      { name: 'List users', method: 'GET', path: '/api/users', roles: 'admin', query: users.listQuery, ok: '200 [user] + pagination', errors: '400, 401, 403' },
      { name: 'Change user role', method: 'PATCH', path: '/api/users/:id/role', roles: 'admin', body: users.changeRole, example: { role: 'organizer' }, ok: '200 user', errors: '400, 401, 403, 404', rules: 'own role cannot be changed (400)' },
      { name: 'Enable or disable user', method: 'PATCH', path: '/api/users/:id/status', roles: 'admin', body: users.changeStatus, example: { isActive: false }, ok: '200 user', errors: '400, 401, 403, 404', rules: 'own account cannot be disabled (400)' },
    ],
  },
  {
    name: 'Event component',
    endpoints: [
      { name: 'Create venue', method: 'POST', path: '/api/venues', roles: 'organizer, admin', body: venues.create, example: { name: 'Innovation Hub {{$timestamp}}', address: '10 Tahrir Square', city: 'Cairo', maxCapacity: 120 }, ok: '201 venue (+ warning when not geocoded)', errors: '400, 401, 403, 409', saves: { venueId: 'data._id' } },
      { name: 'List venues', method: 'GET', path: '/api/venues', roles: ANY, query: venues.listQuery, ok: '200 [venue] + pagination', errors: '400, 401' },
      { name: 'Get venue', method: 'GET', path: '/api/venues/:id', roles: ANY, ok: '200 venue', errors: '400, 401, 404' },
      { name: 'Update venue', method: 'PUT', path: '/api/venues/:id', roles: 'organizer, admin', body: venues.update, example: { maxCapacity: 150 }, ok: '200 venue (+ warning)', errors: '400, 401, 403, 404, 409', rules: 'at least one field; maxCapacity not below an upcoming event (409); re-geocoded when address or city changes' },
      { name: 'Delete venue', method: 'DELETE', path: '/api/venues/:id', roles: 'organizer, admin', ok: '204', errors: '400, 401, 403, 404, 409', rules: '409 while upcoming non-cancelled events exist' },
      { name: 'Create event', method: 'POST', path: '/api/events', roles: 'organizer, admin', body: events.create, example: eventExample, ok: '201 event (draft)', errors: '400, 401, 403, 404, 409', rules: 'start in the future; endTime after startTime; capacity within venue maximum; no venue/time overlap', saves: { eventId: 'data._id' } },
      { name: 'Search events', method: 'GET', path: '/api/events', roles: ANY, query: events.listQuery, ok: '200 [event with seatsLeft] + pagination', errors: '400, 401, 403', rules: 'published only by default; status filter needs admin or mine=true' },
      { name: 'Get event', method: 'GET', path: '/api/events/:id', roles: ANY, ok: '200 event with venue and seatsLeft', errors: '400, 401, 404', rules: 'drafts visible to owner and admin only' },
      { name: 'Update event', method: 'PUT', path: '/api/events/:id', roles: MANAGER, body: events.update, example: { title: 'Robotics Day (updated)', capacity: 60 }, ok: '200 event', errors: '400, 401, 403, 404, 409', rules: 'at least one field; not cancelled/completed; capacity not below confirmed seats' },
      { name: 'Publish event', method: 'PATCH', path: '/api/events/:id/publish', roles: MANAGER, ok: '200 event', errors: '400, 401, 403, 404, 409', rules: 'draft that has not started' },
      { name: 'Cancel event', method: 'PATCH', path: '/api/events/:id/cancel', roles: MANAGER, body: events.cancel, example: { reason: 'Speaker unavailable' }, ok: '200 event', errors: '400, 401, 403, 404, 409' },
      { name: 'Delete event', method: 'DELETE', path: '/api/events/:id', roles: MANAGER, ok: '204', errors: '400, 401, 403, 404, 409', rules: 'drafts or events without registrations' },
      { name: 'Upload banner', method: 'POST', path: '/api/events/:id/banner', roles: MANAGER, file: 'banner', ok: '200 {bannerKey, bannerUrl}', errors: '400, 401, 403, 404, 413, 502', rules: 'multipart field "banner": jpeg, png or webp, at most 2 MB' },
      { name: 'Event weather', method: 'GET', path: '/api/events/:id/weather', roles: ANY, ok: '200 {date, tempMax, tempMin, precipitationProbability, summary}', errors: '400, 401, 404, 422, 502', rules: 'date from today to 15 days ahead; venue needs coordinates' },
    ],
  },
  {
    name: 'Registration and Ticketing component',
    endpoints: [
      { name: 'Register', method: 'POST', path: '/api/registrations', roles: 'attendee', body: registrations.create, example: { eventId: '{{eventId}}' }, ok: '201 registration (confirmed or waiting)', errors: '400, 401, 403, 404, 409', saves: { registrationId: 'data._id', ticketCode: 'data.ticketCode' } },
      { name: 'My registrations', method: 'GET', path: '/api/registrations/me', roles: ANY, query: registrations.myQuery, ok: '200 [registration with event] + pagination', errors: '400, 401' },
      { name: 'Registrations of an event', method: 'GET', path: '/api/registrations/event/:eventId', roles: MANAGER, query: registrations.eventQuery, ok: '200 [registration with user] + pagination', errors: '400, 401, 403, 404' },
      { name: 'Waitlist', method: 'GET', path: '/api/registrations/event/:eventId/waitlist', roles: MANAGER, ok: '200 [registration with user] by position', errors: '400, 401, 403, 404' },
      { name: 'Look up ticket', method: 'GET', path: '/api/registrations/ticket/:ticketCode', roles: MANAGER, params: registrations.ticketParams, ok: '200 registration with user and event', errors: '400, 401, 403, 404' },
      { name: 'Cancel registration', method: 'PATCH', path: '/api/registrations/:id/cancel', roles: 'registration owner, admin', ok: '200 registration', errors: '400, 401, 403, 404, 409', rules: 'not cancelled or checked-in; promotes the waitlist' },
      { name: 'Check in', method: 'PATCH', path: '/api/registrations/:id/check-in', roles: MANAGER, ok: '200 registration', errors: '400, 401, 403, 404, 409', rules: 'confirmed only, on the event date (unless ALLOW_CHECKIN_ANY_DAY)' },
      { name: 'Give feedback', method: 'POST', path: '/api/feedback', roles: 'attendee', body: feedback.create, example: { eventId: '{{eventId}}', rating: 5, comment: 'Great event' }, ok: '201 feedback', errors: '400, 401, 403, 404, 409', rules: 'checked-in attendees, after the event, once' },
      { name: 'Feedback of an event', method: 'GET', path: '/api/feedback/event/:eventId', roles: MANAGER, query: feedback.listQuery, ok: '200 {averageRating, count, items} + pagination', errors: '400, 401, 403, 404' },
    ],
  },
  {
    name: 'Notification and Reporting component',
    endpoints: [
      { name: 'Send announcement', method: 'POST', path: '/api/notifications/announce', roles: MANAGER, body: notifications.announce, example: { eventId: '{{eventId}}', subject: 'Room change', message: 'We moved to Hall B.' }, ok: '202 {recipients, queued}', errors: '400, 401, 403, 404, 409', rules: '409 without confirmed or checked-in attendees' },
      { name: 'Notification log', method: 'GET', path: '/api/notifications/event/:eventId', roles: MANAGER, query: notifications.listQuery, ok: '200 [notification] + pagination', errors: '400, 401, 403, 404' },
      { name: 'Run reminders', method: 'POST', path: '/api/notifications/reminders/run', roles: 'admin', ok: '200 {eventsProcessed, emailsSent}', errors: '401, 403' },
      { name: 'Admin statistics', method: 'GET', path: '/api/reports/admin/stats', roles: 'admin', ok: '200 {usersByRole, eventsByStatus, registrationsByStatus, topEvents, registrationsLast7Days}', errors: '401, 403' },
      { name: 'Event report', method: 'GET', path: '/api/reports/event/:eventId', roles: MANAGER, ok: '200 {capacity, confirmed, waiting, cancelled, checkedIn, capacityUsagePercent, attendanceRatePercent, averageRating, feedbackCount}', errors: '400, 401, 403, 404' },
      { name: 'Event CSV export', method: 'GET', path: '/api/reports/event/:eventId/csv', roles: MANAGER, ok: '200 text/csv attachment (X-Export-Key header when stored in S3)', errors: '400, 401, 403, 404' },
    ],
  },
];

// ---- Check that the table matches the real routes ----

function actualRoutes() {
  return Object.values(routerGroups)
    .flat()
    .flatMap(({ path: base, router }) =>
      router.stack
        .filter((layer) => layer.route)
        .flatMap((layer) =>
          Object.keys(layer.route.methods).map(
            (method) =>
              `${method.toUpperCase()} ${base}${layer.route.path === '/' ? '' : layer.route.path}`
          )
        )
    );
}

function assertComplete() {
  const documented = COMPONENTS.flatMap((c) => c.endpoints.map((e) => `${e.method} ${e.path}`));
  const real = actualRoutes();
  const missing = real.filter((r) => !documented.includes(r));
  const extra = documented.filter((d) => !real.includes(d));
  if (missing.length || extra.length) {
    throw new Error(`Docs out of date. Undocumented: [${missing}] Unknown: [${extra}]`);
  }
  return real.length;
}

// ---- Turning a Joi schema into readable text ----

function describeField(name, field) {
  const notes = [field.type];
  if (field.flags?.presence === 'required') notes.push('required');
  if (field.allow && field.flags?.only) notes.push(`one of ${field.allow.join('/')}`);
  (field.rules || []).forEach(({ name: rule, args }) => {
    if (['min', 'max'].includes(rule)) notes.push(`${rule} ${args.limit}`);
    else if (rule === 'integer') notes.push('integer');
    else if (rule === 'email') notes.push('email');
    else if (rule === 'pattern') {
      notes.push(args.options?.name ? `needs a ${args.options.name}` : `pattern ${args.regex}`);
    }
  });
  if (field.flags?.default !== undefined) notes.push(`default ${JSON.stringify(field.flags.default)}`);
  return `**${name}**: ${notes.join(', ')}`;
}

function describeSchema(schema) {
  if (!schema) return [];
  return Object.entries(schema.describe().keys).map(([name, field]) => describeField(name, field));
}

const cell = (text) => String(text).replace(/\|/g, '\\|');

function requestColumns(endpoint) {
  const fields = describeSchema(endpoint.body || endpoint.query || endpoint.params);
  const pathParams = (endpoint.path.match(/:\w+/g) || []).map((p) => p.slice(1));
  const parts = [];
  if (pathParams.length) parts.push(`path: ${pathParams.join(', ')}`);
  if (endpoint.file) parts.push(`multipart: ${endpoint.file}`);
  if (fields.length) {
    const keys = Object.keys((endpoint.body || endpoint.query || endpoint.params).describe().keys);
    parts.push(`${endpoint.body ? 'body' : endpoint.query ? 'query' : 'path rules'}: ${keys.join(', ')}`);
  }

  const validations = [...fields];
  if (pathParams.some((p) => p !== 'ticketCode')) validations.unshift('ids must be 24 hex characters');
  if (endpoint.rules) validations.push(endpoint.rules);
  return [parts.join('; ') || 'none', validations.join('<br>') || 'none'];
}

function apiTables(total) {
  const lines = [
    '# CloudEvents API reference',
    '',
    'Generated by `scripts/generate-docs.js` (`npm run docs`). Do not edit by hand.',
    '',
    `${total} endpoints. All except sign-up and log-in need \`Authorization: Bearer <token>\`.`,
    '',
    'Success: `{ success: true, message?, data, pagination? }`. ' +
      'Error: `{ success: false, message, errors?: [{ field, message }] }`.',
    'Every endpoint can also answer 500 for an unexpected server error. Unknown routes answer 404.',
  ];
  COMPONENTS.forEach((component) => {
    lines.push(
      '',
      `## ${component.name}`,
      '',
      '| Method | Path | Roles | Request body / query | Validations | Success response | Error codes |',
      '|---|---|---|---|---|---|---|'
    );
    component.endpoints.forEach((e) => {
      const row = [e.method, `\`${e.path}\``, e.roles, ...requestColumns(e), e.ok, e.errors];
      lines.push(`| ${row.map(cell).join(' | ')} |`);
    });
  });
  return `${lines.join('\n')}\n`;
}

// ---- Postman collection ----

const ID_VARIABLES = {
  '/api/users': 'userId',
  '/api/venues': 'venueId',
  '/api/events': 'eventId',
  '/api/registrations': 'registrationId',
};

// Which saved login each request is sent with.
function tokenFor({ roles, path: urlPath }) {
  if (roles === 'public') return null;
  if (roles === 'admin') return 'adminToken';
  const attendee = ['attendee', 'registration owner, admin'].includes(roles);
  return attendee || urlPath === '/api/registrations/me' ? 'attendeeToken' : 'organizerToken';
}

const script = (listen, exec) => ({ listen, script: { type: 'text/javascript', exec } });

// After a successful call, remember ids and tokens for the next requests.
function saveScript(saves) {
  const lines = ['if (pm.response.code < 300) {', '  const body = pm.response.json();'];
  Object.entries(saves).forEach(([variable, source]) => {
    lines.push(`  if (body.${source}) pm.collectionVariables.set('${variable}', body.${source});`);
  });
  return script('test', [...lines, '}']);
}

// The event date is always "today + daysAhead", so the collection never goes out of date.
const DATE_SCRIPT = script('prerequest', [
  "const days = Number(pm.collectionVariables.get('daysAhead'));",
  'const date = new Date(Date.now() + days * 86400000);',
  "pm.collectionVariables.set('eventDate', date.toISOString().slice(0, 10));",
]);

function postmanRequest(endpoint) {
  // Replace :id with the variable matching the resource, :eventId with {{eventId}}.
  const base = endpoint.path.split('/').slice(0, 3).join('/');
  const urlPath = endpoint.path
    .replace(':id', `{{${endpoint.idVariable || ID_VARIABLES[base]}}}`)
    .replace(/:(\w+)/g, '{{$1}}');

  const query = endpoint.query
    ? Object.keys(endpoint.query.describe().keys).map((key) => ({
        key,
        value: key === 'page' ? '1' : key === 'limit' ? '10' : '',
        disabled: true,
      }))
    : [];

  const token = tokenFor(endpoint);
  const description = [
    `Roles: ${endpoint.roles}. Success: ${endpoint.ok}. Errors: ${endpoint.errors}.`,
    endpoint.rules && `Rules: ${endpoint.rules}.`,
    endpoint.note && `NOTE: ${endpoint.note}`,
  ];
  const request = {
    method: endpoint.method,
    header: [],
    url: {
      raw: `{{baseUrl}}${urlPath}`,
      host: ['{{baseUrl}}'],
      path: urlPath.split('/').filter(Boolean),
      ...(query.length && { query }),
    },
    auth: token
      ? { type: 'bearer', bearer: [{ key: 'token', value: `{{${token}}}`, type: 'string' }] }
      : { type: 'noauth' },
    description: description.filter(Boolean).join(' '),
  };
  if (endpoint.example) {
    request.header.push({ key: 'Content-Type', value: 'application/json' });
    request.body = {
      mode: 'raw',
      raw: JSON.stringify(endpoint.example, null, 2),
      options: { raw: { language: 'json' } },
    };
  }
  if (endpoint.file) {
    request.body = { mode: 'formdata', formdata: [{ key: endpoint.file, type: 'file', src: [] }] };
  }

  const events = [];
  if (endpoint.example?.date) events.push(DATE_SCRIPT);
  if (endpoint.saves) events.push(saveScript(endpoint.saves));
  return { name: endpoint.name, request, ...(events.length && { event: events }) };
}

const NOTES = {
  'Upload banner': 'choose an image file in the Body tab. Answers 502 unless an S3 emulator is running.',
  'Check in': 'needs ALLOW_CHECKIN_ANY_DAY=true in backend/.env, otherwise 409 before the event date.',
  'Give feedback': 'answers 409 until the event is over.',
  'Event CSV export': 'the X-Export-Key header only appears when an S3 emulator is running.',
};

// Folders are arranged so that sending the requests from top to bottom works.
function postmanFolders() {
  const all = COMPONENTS.flatMap((c) => c.endpoints);
  const find = (name) => all.find((e) => e.name === name);

  const login = (role, email, password) => ({
    ...find('Log in'),
    name: `Log in as ${role}`,
    example: { email, password: `{{${password}}}` },
    saves: { [`${role}Token`]: 'data.token' },
  });

  // These would break the requests after them, so they run at the end.
  const moved = ['Log in', 'Cancel event', 'Delete event', 'Delete venue'];
  const folders = COMPONENTS.map((c) => ({
    name: c.name,
    item: c.endpoints
      .filter((e) => !moved.includes(e.name))
      .flatMap((e) => {
        const request = postmanRequest({ ...e, note: NOTES[e.name] });
        if (e.name !== 'Cancel registration') return [request];
        // Register once more so that check-in has a confirmed registration to work on.
        return [request, postmanRequest({ ...find('Register'), name: 'Register again' })];
      }),
  }));

  const temporaryVenue = {
    ...find('Create venue'),
    name: 'Create temporary venue',
    saves: { tempVenueId: 'data._id' },
  };
  const temporaryEvent = {
    ...find('Create event'),
    name: 'Create temporary draft event',
    example: { ...eventExample, venueId: '{{tempVenueId}}' },
    saves: { tempEventId: 'data._id' },
  };

  return [
    {
      name: '0. Start here - log in',
      item: [
        login('organizer', 'organizer1@cloudevents.test', 'demoPassword'),
        login('attendee', 'attendee1@cloudevents.test', 'demoPassword'),
        login('admin', '{{adminEmail}}', 'adminPassword'),
      ].map(postmanRequest),
    },
    ...folders,
    {
      name: 'Cancel and delete (run last)',
      item: [
        find('Cancel event'),
        temporaryVenue,
        temporaryEvent,
        { ...find('Delete event'), idVariable: 'tempEventId' },
        { ...find('Delete venue'), idVariable: 'tempVenueId' },
      ].map(postmanRequest),
    },
  ];
}

function postmanCollection() {
  const variable = (key, value = '') => ({ key, value });
  const saved = [
    'eventDate',
    'organizerToken',
    'attendeeToken',
    'adminToken',
    'userId',
    'venueId',
    'eventId',
    'registrationId',
    'ticketCode',
    'tempVenueId',
    'tempEventId',
  ];
  return {
    info: {
      name: 'CloudEvents API',
      description: [
        '1. Load the demo data (npm run seed) and start the API (npm run dev).',
        '2. In the Variables tab set demoPassword (SEED_DEMO_PASSWORD) and adminPassword (SEED_ADMIN_PASSWORD) from backend/.env, then save.',
        '3. Send the three log-in requests, then work from top to bottom. Tokens and ids are saved automatically.',
        'The /api/auth requests are limited to 20 per 15 minutes.',
      ].join('\n\n'),
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    variable: [
      variable('baseUrl', 'http://localhost:4000'),
      variable('demoPassword'),
      variable('adminEmail', 'admin@cloudevents.test'),
      variable('adminPassword'),
      variable('daysAhead', '5'),
      ...saved.map((key) => variable(key)),
    ],
    item: postmanFolders(),
  };
}

function main() {
  const total = assertComplete();
  fs.mkdirSync(DOCS, { recursive: true });
  fs.writeFileSync(path.join(DOCS, 'api-tables.md'), apiTables(total));
  fs.writeFileSync(
    path.join(DOCS, 'postman_collection.json'),
    `${JSON.stringify(postmanCollection(), null, 2)}\n`
  );
  console.log(`Documented ${total} endpoints in docs/api-tables.md and docs/postman_collection.json`);
}

main();
