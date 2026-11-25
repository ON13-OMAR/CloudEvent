// End-to-end test of the whole system on the deployed Floci stack (API Gateway -> Lambdas -> Mongo,
// DynamoDB, S3, SQS, SES, Cognito, Scheduler). It follows one event through its complete lifecycle.
//   usage: node tests/e2e/run.mjs        (needs deploy-all.sh + seed.sh)
// Writes docs/13-integrated-testing.md.
import fs from 'node:fs';
import path from 'node:path';
import {
  ROOT,
  API_URL,
  DEMO,
  Recorder,
  call,
  createUser,
  iso,
  login,
  mailTo,
  sleep,
  waitForEmail,
} from '../lib/index.mjs';

const rec = new Recorder();
const run = Date.now().toString(36);
const title = `E2E Summit ${run}`;
const started = Date.now();
console.log(`E2E run ${run} against ${API_URL}\n`);

// ---------------------------------------------------------------- accounts
const org1 = await login(DEMO('organizer1'));
const org2 = await login(DEMO('organizer2'));
const admin = await login(DEMO('admin'));
const [a1, a2, a3, a4] = await Promise.all([
  createUser('e2e-a1'),
  createUser('e2e-a2'),
  createUser('e2e-a3'),
  createUser('e2e-a4'),
]);

// ---------------------------------------------------------------- venue + event (event service)
const venueRes = await call('POST', '/api/venues', {
  token: org1.token,
  body: {
    name: `E2E Hall ${run}`,
    address: 'Cairo University, Giza, Egypt',
    maxCapacity: 50,
    isOutdoor: false,
  },
});
rec.status(
  'E2E-01',
  'Organizer creates a venue (address geocoded through Nominatim)',
  venueRes,
  201,
  (r) => r.body.city && r.body.location?.lat,
);
const venueId = venueRes.body?.id;

const START = 150_000; // the event starts 150 s from now and lasts 60 s, so the whole lifecycle fits
const evRes = await call('POST', '/api/events', {
  token: org1.token,
  body: {
    title,
    description: 'End-to-end lifecycle test',
    category: 'workshop',
    startAt: iso(START),
    endAt: iso(START + 60_000),
    venueId,
    capacity: 2,
  },
});
rec.status(
  'E2E-02',
  'Organizer creates an event (capacity 2) - draft',
  evRes,
  201,
  (r) => r.body.status === 'draft' && r.body.seatsLeft === 2,
);
const eventId = evRes.body?.id;

rec.status(
  'E2E-03',
  'A draft is invisible to attendees',
  await call('GET', `/api/events/${eventId}`, { token: a1.token }),
  404,
);
rec.status(
  'E2E-04',
  'Organizer publishes the event',
  await call('PATCH', `/api/events/${eventId}/status`, {
    token: org1.token,
    body: { status: 'published' },
  }),
  200,
  (r) => r.body.status === 'published',
);

const search = await call('GET', `/api/events?q=${encodeURIComponent(run)}&pageSize=5`, {
  token: a1.token,
});
rec.status('E2E-05', 'Attendee finds the event by full-text search', search, 200, (r) =>
  r.body.items.some((e) => e.id === eventId),
);

// the venue-clash rule must be checked while the event is still upcoming (past times are rejected first)
rec.status(
  'E2E-43',
  'Venue clash with the existing event -> 409 VENUE_CLASH',
  await call('POST', '/api/events', {
    token: org2.token,
    body: {
      title: 'Clash',
      category: 'meetup',
      startAt: evRes.body.startAt,
      endAt: evRes.body.endAt,
      venueId,
      capacity: 1,
    },
  }),
  409,
  (r) => r.body.error.code === 'VENUE_CLASH' && r.body.error.details.title === title,
);

// ---------------------------------------------------------------- registration service (Lambda Invoke into event-internal)
const r1 = await call('POST', `/api/events/${eventId}/registrations`, { token: a1.token });
rec.status(
  'E2E-06',
  'Attendee 1 registers: seat reserved, ticket issued',
  r1,
  201,
  (r) => r.body.outcome === 'confirmed' && /^CE-/.test(r.body.ticketCode),
);
const r2 = await call('POST', `/api/events/${eventId}/registrations`, { token: a2.token });
rec.status(
  'E2E-07',
  'Attendee 2 registers: event is now full',
  r2,
  201,
  (r) => r.body.outcome === 'confirmed',
);
const full = await call('GET', `/api/events/${eventId}`, { token: a1.token });
rec.add(
  'E2E-08',
  'Event shows 0 seats left',
  'seatsLeft 0',
  `seatsLeft ${full.body?.seatsLeft}`,
  full.body?.seatsLeft === 0,
);
const r3 = await call('POST', `/api/events/${eventId}/registrations`, { token: a3.token });
rec.status(
  'E2E-09',
  'Attendee 3 is put on the waiting list (#1)',
  r3,
  201,
  (r) => r.body.outcome === 'waitlisted' && r.body.waitlistPosition === 1 && !r.body.ticketCode,
);
const r4 = await call('POST', `/api/events/${eventId}/registrations`, { token: a4.token });
rec.status(
  'E2E-10',
  'Attendee 4 is put on the waiting list (#2)',
  r4,
  201,
  (r) => r.body.waitlistPosition === 2,
);
rec.status(
  'E2E-11',
  'Duplicate registration is rejected',
  await call('POST', `/api/events/${eventId}/registrations`, { token: a1.token }),
  409,
  (r) => r.body.error.code === 'ALREADY_REGISTERED',
);

// ---------------------------------------------------------------- notification service (SQS -> Lambda -> SES)
const mail1 = await waitForEmail(mailTo(a1.email, `registered: ${title}`));
rec.add(
  'E2E-12',
  'Confirmation e-mail captured in SES (queue -> consumer -> SES)',
  'e-mail with ticket code',
  mail1
    ? `to ${a1.email}, ticket ${r1.body.ticketCode} ${String(mail1.Body?.text_part).includes(r1.body.ticketCode) ? 'present' : 'MISSING'}`
    : 'no e-mail',
  mail1 && String(mail1.Body?.text_part).includes(r1.body.ticketCode),
);

// ---------------------------------------------------------------- cancellation promotes the waiting list
rec.status(
  'E2E-13',
  'Attendee 1 cancels -> seat freed',
  await call('DELETE', `/api/registrations/${r1.body?.id}`, { token: a1.token }),
  204,
);
const promoted = await call('GET', '/api/registrations/me', { token: a3.token });
const p3 = promoted.body?.items?.[0];
rec.add(
  'E2E-14',
  'Attendee 3 is auto-promoted with a new ticket',
  'confirmed + ticket',
  `${p3?.status} ${p3?.ticketCode || ''}`,
  p3?.status === 'confirmed' && /^CE-/.test(p3?.ticketCode),
);
const after4 = await call('GET', '/api/registrations/me', { token: a4.token });
rec.add(
  'E2E-15',
  'Waiting list is renumbered (attendee 4 is now #1)',
  'waitlisted #1',
  `${after4.body?.items?.[0]?.status} #${after4.body?.items?.[0]?.waitlistPosition}`,
  after4.body?.items?.[0]?.waitlistPosition === 1,
);
const seats = await call('GET', `/api/events/${eventId}`, { token: org1.token });
rec.add(
  'E2E-16',
  'Seat count stays at capacity after the promotion (no overbooking)',
  'seatsTaken 2/2',
  `seatsTaken ${seats.body?.seatsTaken}/${seats.body?.capacity}`,
  seats.body?.seatsTaken === 2,
);
const promoMail = await waitForEmail(mailTo(a3.email, 'a seat opened up'));
rec.add(
  'E2E-17',
  'Promotion e-mail captured in SES',
  'e-mail to attendee 3',
  promoMail ? 'received' : 'missing',
  Boolean(promoMail),
);

// ---------------------------------------------------------------- check-in (registration service)
const t2 = r2.body?.ticketCode;
const t3 = p3?.ticketCode;
rec.status(
  'E2E-18',
  'Another organizer cannot check anybody in',
  await call('PATCH', '/api/registrations/checkin', {
    token: org2.token,
    body: { ticketCode: t2 },
  }),
  403,
);
rec.status(
  'E2E-19',
  'An attendee cannot check anybody in',
  await call('PATCH', '/api/registrations/checkin', { token: a2.token, body: { ticketCode: t2 } }),
  403,
);
rec.status(
  'E2E-20',
  'Event organizer checks attendee 2 in',
  await call('PATCH', '/api/registrations/checkin', {
    token: org1.token,
    body: { ticketCode: t2 },
  }),
  200,
  (r) => r.body.status === 'checked_in',
);
rec.status(
  'E2E-21',
  'Event organizer checks attendee 3 in',
  await call('PATCH', '/api/registrations/checkin', {
    token: org1.token,
    body: { ticketCode: t3 },
  }),
  200,
);
rec.status(
  'E2E-22',
  'The same ticket cannot be used twice',
  await call('PATCH', '/api/registrations/checkin', {
    token: org1.token,
    body: { ticketCode: t2 },
  }),
  409,
  (r) => r.body.error.code === 'ALREADY_CHECKED_IN',
);

const list = await call('GET', `/api/events/${eventId}/registrations`, { token: org1.token });
rec.add(
  'E2E-23',
  'Organizer sees the counts per status',
  'checked_in 2, waitlisted 1, cancelled 1',
  JSON.stringify(list.body?.counts),
  list.body?.counts?.checked_in === 2 &&
    list.body?.counts?.waitlisted === 1 &&
    list.body?.counts?.cancelled === 1,
);

// ---------------------------------------------------------------- report + announcement
const report = await call('GET', `/api/events/${eventId}/report`, { token: org1.token });
rec.add(
  'E2E-24',
  'Report numbers are correct',
  'fill 100%, check-in 100%, waiting 1',
  `fill ${report.body?.fillRate}, check-in ${report.body?.checkInRate}, waiting ${report.body?.waitingListLength}`,
  report.body?.fillRate === 1 &&
    report.body?.checkInRate === 1 &&
    report.body?.waitingListLength === 1,
);
const csv = await call('GET', `/api/events/${eventId}/report?format=csv`, { token: org1.token });
rec.status(
  'E2E-25',
  'CSV export is a text/csv download containing the attendees',
  csv,
  200,
  (r) => /text\/csv/.test(r.headers.get('content-type')) && r.text.includes(a2.email),
);
const ann = await call('POST', `/api/events/${eventId}/announcements`, {
  token: org1.token,
  body: { subject: 'Doors open soon', body: 'Please bring your ticket code.' },
});
rec.status(
  'E2E-26',
  'Organizer sends an announcement (accepted, delivered asynchronously)',
  ann,
  202,
  (r) => r.body.status === 'queued',
);
const annMail = await waitForEmail(mailTo(a2.email, 'Doors open soon'));
rec.add(
  'E2E-27',
  'Announcement e-mail captured for a checked-in attendee',
  'e-mail to attendee 2',
  annMail ? 'received' : 'missing',
  Boolean(annMail),
);
rec.status(
  'E2E-28',
  'Attendee cannot post announcements',
  await call('POST', `/api/events/${eventId}/announcements`, {
    token: a2.token,
    body: { subject: 'Hack', body: 'x' },
  }),
  403,
);

// ---------------------------------------------------------------- feedback after the event
rec.status(
  'E2E-29',
  'Feedback before the event ends is refused',
  await call('POST', `/api/events/${eventId}/feedback`, { token: a2.token, body: { rating: 5 } }),
  409,
  (r) => r.body.error.code === 'EVENT_NOT_ENDED',
);
const endsAt = new Date(evRes.body.endAt).getTime();
const wait = endsAt - Date.now() + 2000;
if (wait > 0) {
  console.log(`... waiting ${Math.ceil(wait / 1000)} s for the event to end`);
  await sleep(wait);
}
rec.status(
  'E2E-30',
  'Checked-in attendee 2 leaves feedback',
  await call('POST', `/api/events/${eventId}/feedback`, {
    token: a2.token,
    body: { rating: 5, comment: 'Great!' },
  }),
  201,
);
rec.status(
  'E2E-31',
  'Checked-in attendee 3 leaves feedback',
  await call('POST', `/api/events/${eventId}/feedback`, { token: a3.token, body: { rating: 4 } }),
  201,
);
rec.status(
  'E2E-32',
  'Attendee 4 never attended: feedback refused',
  await call('POST', `/api/events/${eventId}/feedback`, { token: a4.token, body: { rating: 1 } }),
  403,
  (r) => r.body.error.code === 'NOT_ATTENDED',
);
rec.status(
  'E2E-33',
  'Second feedback from the same attendee is refused',
  await call('POST', `/api/events/${eventId}/feedback`, { token: a2.token, body: { rating: 3 } }),
  409,
);
rec.status(
  'E2E-34',
  'Organizer completes the finished event',
  await call('PATCH', `/api/events/${eventId}/status`, {
    token: org1.token,
    body: { status: 'completed' },
  }),
  200,
);
const report2 = await call('GET', `/api/events/${eventId}/report`, { token: org1.token });
rec.add(
  'E2E-35',
  'Final report includes the ratings',
  'average 4.5 from 2 reviews',
  `average ${report2.body?.averageRating} from ${report2.body?.feedbackCount}`,
  report2.body?.averageRating === 4.5 && report2.body?.feedbackCount === 2,
);
rec.status(
  'E2E-36',
  'Registering for a completed event is refused',
  await call('POST', `/api/events/${eventId}/registrations`, {
    token: (await createUser('e2e-late')).token,
  }),
  409,
);

const notes = await call('GET', '/api/notifications/me?limit=20', { token: a2.token });
const subjects = (notes.body?.items || []).map((n) => n.subject);
rec.add(
  'E2E-37',
  "Attendee 2's notification history (DynamoDB) lists confirmation + announcement",
  'both present',
  `${subjects.length} items`,
  subjects.some((s) => s.includes('registered')) &&
    subjects.some((s) => s.includes('Doors open soon')),
);

const stats = await call('GET', '/api/admin/stats', { token: admin.token });
rec.status(
  'E2E-38',
  'Admin statistics reflect the platform',
  stats,
  200,
  (r) => r.body.registrations.total >= 4 && r.body.eventsByStatus.completed >= 1,
);

// ---------------------------------------------------------------- invalid cases across the services
rec.status('E2E-40', 'No token -> 401', await call('GET', '/api/events'), 401);
rec.status(
  'E2E-41',
  'Attendee creates an event -> 403',
  await call('POST', '/api/events', { token: a1.token, body: {} }),
  403,
);
rec.status(
  'E2E-42',
  'Invalid input (capacity 0, past date) -> 400',
  await call('POST', '/api/events', {
    token: org1.token,
    body: {
      title: 'Bad event',
      category: 'meetup',
      startAt: iso(-3_600_000),
      endAt: iso(-1_800_000),
      venueId,
      capacity: 0,
    },
  }),
  400,
);
rec.status(
  'E2E-44',
  "IDOR: attendee 4 reads attendee 2's registration -> 403",
  await call('GET', `/api/registrations/${r2.body?.id}`, { token: a4.token }),
  403,
);
rec.status(
  'E2E-45',
  'IDOR: another organizer edits the event -> 403',
  await call('PUT', `/api/events/${eventId}`, {
    token: org2.token,
    body: {
      title: 'Hijack',
      category: 'meetup',
      startAt: evRes.body.startAt,
      endAt: evRes.body.endAt,
      venueId,
      capacity: 2,
    },
  }),
  403,
);
rec.status(
  'E2E-46',
  'Cancelled/completed event cannot be edited -> 409',
  await call('PUT', `/api/events/${eventId}`, {
    token: org1.token,
    body: {
      title: 'Late edit',
      category: 'meetup',
      startAt: evRes.body.startAt,
      endAt: evRes.body.endAt,
      venueId,
      capacity: 2,
    },
  }),
  409,
);
rec.status(
  'E2E-47',
  'Attendee calls an admin endpoint -> 403',
  await call('GET', '/api/admin/users', { token: a1.token }),
  403,
);
rec.status(
  'E2E-48',
  'Unknown event id -> 404',
  await call('GET', `/api/events/${'0'.repeat(24)}`, { token: a1.token }),
  404,
);
rec.status(
  'E2E-49',
  'Malformed id -> 400',
  await call('GET', '/api/events/not-an-id', { token: a1.token }),
  400,
);

// ---------------------------------------------------------------- write the report
const seconds = Math.round((Date.now() - started) / 1000);
const readIf = (p) =>
  fs.existsSync(p) ? fs.readFileSync(p, 'utf8').trim() : 'not run yet (npm run test:postman)';
const newmanSummary = readIf(path.join(ROOT, 'tests', 'postman', 'results', 'summary.txt'));
const passed = rec.rows.filter((r) => r.pass).length;
const md = `# 13 - Integrated testing

Generated by \`node tests/e2e/run.mjs\` on ${new Date().toISOString()} against the deployed Floci stack
(API Gateway \`${API_URL}\`). Run id \`${run}\`, duration ${seconds} s, **${passed}/${rec.rows.length} checks passed**.

The test follows one event through its whole life using only the public API, across all three services:
**event-service** (venue, event, status, search) -> **registration-service** (registration, waiting list,
promotion, check-in, feedback; seats reserved through a Lambda Invoke into \`event-internal\`) ->
**notification-service** (SQS -> consumer Lambda -> SES e-mails, DynamoDB history, reports, announcements, admin
statistics). E-mail checks read the captured SES inbox (\`GET ${'http://localhost:4566'}/_aws/ses\`).

## Results

${rec.markdownTable(['id', 'scenario', 'expected', 'actual', 'result'])}

## Other test layers

| Layer | Tool | Where | Count |
|---|---|---|---|
| Unit + integration (in-memory MongoDB, mocked AWS) | Jest + Supertest | \`packages/*/tests\`, \`services/*/tests\` | see \`npm test\` (322) |
| Frontend unit | Vitest | \`frontend/src/__tests__\` | 15 |
| API collection | Postman + Newman | \`tests/postman\` (folders Auth, Event, Registration, Notification, Admin, Security) | ${newmanSummary} |
| Security | scripted | \`tests/security\` -> \`docs/12-security-tests.md\` | see that file |
`;
fs.writeFileSync(path.join(ROOT, 'docs', '13-integrated-testing.md'), md);
console.log(
  `\n${passed}/${rec.rows.length} checks passed in ${seconds} s -> docs/13-integrated-testing.md`,
);
process.exit(rec.failed.length ? 1 : 0);
