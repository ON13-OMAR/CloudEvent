const { render, escapeHtml, oneLine, formatWhen } = require('../../src/templates');
const { computeMetrics, CSV_COLUMNS } = require('../../src/services/report.service');
const { toCsv } = require('@cloudevents/shared');
const {
  announcementBody,
  notificationsQuery,
  roleBody,
  statusBody,
  auditQuery,
} = require('../../src/validators/notification.validator');

const base = {
  eventTitle: 'Cloud Day',
  title: 'Cloud Day',
  startAt: '2030-03-05T10:00:00.000Z',
  venue: { name: 'Grand Hall', address: '1 Tahrir Sq', city: 'Cairo' },
  userName: 'Alice',
  ticketCode: 'CE-AAAA-BBBB',
  waitlistPosition: 3,
};

describe('e-mail templates', () => {
  test.each([
    ['REGISTRATION_CONFIRMED', /registered/i, 'CE-AAAA-BBBB'],
    ['WAITLISTED', /waiting list/i, 'number 3'],
    ['WAITLIST_PROMOTED', /seat/i, 'CE-AAAA-BBBB'],
    ['REGISTRATION_CANCELLED', /cancelled/i, 'Cloud Day'],
    ['EVENT_UPDATED', /updated/i, 'Grand Hall'],
    ['EVENT_CANCELLED', /cancelled/i, 'Cloud Day'],
    ['REMINDER', /reminder/i, 'Grand Hall'],
  ])('%s renders subject, text and html', (type, subject, mustContain) => {
    const mail = render(type, base);
    expect(mail.subject).toMatch(subject);
    expect(mail.text).toContain(mustContain);
    expect(mail.html).toContain(mustContain);
    expect(mail.subject).not.toMatch(/[\r\n]/);
  });
  test('ANNOUNCEMENT uses the organizer subject and body', () => {
    const mail = render('ANNOUNCEMENT', { ...base, subject: 'Room change', body: 'Now in room B' });
    expect(mail.subject).toBe('[Cloud Day] Room change');
    expect(mail.text).toContain('Now in room B');
  });
  test('reminder includes the rain warning only when flagged', () => {
    expect(render('REMINDER', { ...base, weatherWarning: 'OUTDOOR_RAIN_RISK' }).text).toMatch(
      /rain or storms/,
    );
    expect(render('REMINDER', { ...base, weatherWarning: null }).text).not.toMatch(/rain/);
  });
  test('user-controlled values are HTML-escaped (stored XSS in e-mail)', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const mail = render('ANNOUNCEMENT', {
      ...base,
      eventTitle: evil,
      subject: evil,
      body: `${evil}\n"quoted" & 'x'`,
    });
    expect(mail.html).not.toContain('<img');
    expect(mail.html).toContain('&lt;img');
    expect(mail.html).toContain('&amp;');
    expect(mail.html).toContain('<br>');
  });
  test('header injection: CR/LF are stripped from subjects', () => {
    const mail = render('ANNOUNCEMENT', { ...base, subject: 'Hi\r\nBcc: evil@x.com', body: 'x' });
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(oneLine('a\r\nb\tc')).toBe('a b c');
  });
  test('unknown type throws; helpers behave', () => {
    expect(() => render('NOPE', base)).toThrow(/No e-mail template/);
    expect(escapeHtml(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;');
    expect(formatWhen(undefined)).toBe('to be announced');
    expect(formatWhen('2030-03-05T10:00:00Z')).toContain('UTC');
  });
});

describe('report metrics', () => {
  test('computes rates from the registration counts', () => {
    const m = computeMetrics(
      { capacity: 10, seatsTaken: 8 },
      { confirmed: 5, checked_in: 3, waitlisted: 4, cancelled: 2 },
      [5, 4, 4],
    );
    expect(m).toMatchObject({
      registrationsByStatus: { confirmed: 5, waitlisted: 4, cancelled: 2, checked_in: 3 },
      seatHolders: 8,
      checkInRate: 0.375,
      fillRate: 0.8,
      waitingListLength: 4,
      averageRating: 4.33,
      feedbackCount: 3,
    });
  });
  test('empty event: null rates instead of NaN', () => {
    const m = computeMetrics({ capacity: 0, seatsTaken: 0 }, {}, []);
    expect(m).toMatchObject({
      checkInRate: null,
      fillRate: null,
      averageRating: null,
      seatHolders: 0,
    });
  });
  test('CSV export neutralises formula injection in attendee names', () => {
    const csv = toCsv(
      [{ name: '=HYPERLINK("http://evil","x")', email: '+cmd@x.com', status: 'confirmed' }],
      CSV_COLUMNS,
    );
    const row = csv.split('\r\n')[1];
    expect(row.startsWith(`"'=HYPERLINK(`)).toBe(true);
    expect(row).toContain("'+cmd@x.com");
  });
});

describe('validators', () => {
  test('announcement body', () => {
    expect(announcementBody.safeParse({ subject: 'Room change', body: 'Now in B' }).success).toBe(
      true,
    );
    for (const bad of [
      { subject: 'ab', body: 'x' },
      { subject: 'x'.repeat(121), body: 'x' },
      { subject: 'ok subject', body: 'x'.repeat(2001) },
      { subject: 'ok subject', body: '<script>alert(1)</script>' },
      { subject: 'ok subject', body: '' },
      { subject: 'ok subject', body: 'x', eventId: 'a' },
    ]) {
      expect(announcementBody.safeParse(bad).success).toBe(false);
    }
  });
  test('other schemas', () => {
    expect(notificationsQuery.parse({}).limit).toBe(20);
    expect(notificationsQuery.safeParse({ limit: 51 }).success).toBe(false);
    expect(roleBody.safeParse({ role: 'superuser' }).success).toBe(false);
    expect(roleBody.safeParse({ role: 'organizer' }).success).toBe(true);
    expect(statusBody.safeParse({ status: 'deleted' }).success).toBe(false);
    expect(auditQuery.safeParse({ date: '2030-1-1' }).success).toBe(false);
    expect(auditQuery.parse({ result: 'denied' }).limit).toBe(100);
  });
});
