const { z } = require('zod');
const { MESSAGE_TYPES, logger } = require('@cloudevents/shared');
const repo = require('../repositories/notification.repository');
const { sendEmail } = require('./email.service');
const { render } = require('../templates');
const { ReadRegistration } = require('../readModels');

const envelopeSchema = z.object({
  id: z.string().min(8).max(100),
  type: z.enum(Object.values(MESSAGE_TYPES)),
  version: z.number().optional(),
  occurredAt: z.string().datetime(),
  payload: z.object({}).passthrough(),
});

/** Message types addressed to one person (the payload names the recipient). */
const SINGLE_RECIPIENT = new Set([
  MESSAGE_TYPES.REGISTRATION_CONFIRMED,
  MESSAGE_TYPES.WAITLISTED,
  MESSAGE_TYPES.WAITLIST_PROMOTED,
  MESSAGE_TYPES.REGISTRATION_CANCELLED,
]);

/** Statuses that receive a broadcast for the message type. */
const BROADCAST_STATUSES = {
  [MESSAGE_TYPES.EVENT_UPDATED]: ['confirmed', 'waitlisted'],
  [MESSAGE_TYPES.EVENT_CANCELLED]: ['confirmed', 'waitlisted'],
  [MESSAGE_TYPES.ANNOUNCEMENT]: ['confirmed', 'waitlisted', 'checked_in'],
};

/**
 * Who should receive a message.
 * @returns {Promise<Array<{userId: string, email: string, name: string, ticketCode?: string}>>}
 */
const resolveRecipients = async (type, payload) => {
  if (SINGLE_RECIPIENT.has(type)) {
    if (!payload.userId || !payload.userEmail) throw new Error(`${type} payload has no recipient`);
    return [
      { userId: payload.userId, email: payload.userEmail, name: payload.userName || 'there' },
    ];
  }
  if (!payload.eventId) throw new Error(`${type} payload has no eventId`);
  const regs = await ReadRegistration.find({
    eventId: payload.eventId,
    status: { $in: BROADCAST_STATUSES[type] },
  }).lean();
  return regs.map((r) => ({
    userId: r.userId,
    email: r.userEmail,
    name: r.userName,
    ticketCode: r.ticketCode,
  }));
};

/**
 * Delivers one e-mail to one recipient exactly once per (user, sk).
 *
 * 1. conditional PutItem creates a `pending` Notifications record (fails if it exists);
 * 2. when it already exists and was `sent`, the delivery is a duplicate (SQS redelivery) -> skipped;
 * 3. otherwise SES SendEmail, then the record becomes `sent` (message id) or `failed`.
 *
 * @returns {Promise<'sent'|'duplicate'>}
 */
const deliver = async ({ recipient, type, eventId, sk, mail }) => {
  const created = await repo.reserve({
    userId: recipient.userId,
    sk,
    type,
    eventId: String(eventId),
    subject: mail.subject,
    status: 'pending',
  });
  if (!created) {
    const existing = await repo.get(recipient.userId, sk);
    if (existing?.status === 'sent') return 'duplicate';
  }
  try {
    const messageId = await sendEmail({ to: recipient.email, ...mail });
    await repo.mark(recipient.userId, sk, 'sent', { messageId });
    return 'sent';
  } catch (err) {
    await repo.mark(recipient.userId, sk, 'failed', { error: err.name }).catch(() => {});
    throw err;
  }
};

/**
 * Handles one SQS message body (a typed envelope). Throws when the message is malformed or any
 * recipient could not be served, so SQS retries it (max 3 receives, then the DLQ). Recipients that
 * were already served are skipped on the retry (idempotent).
 *
 * @param {string} body raw JSON
 * @returns {Promise<{type: string, sent: number, duplicates: number}>}
 */
const processEnvelope = async (body) => {
  const envelope = envelopeSchema.parse(JSON.parse(body));
  const { type, payload } = envelope;
  const recipients = await resolveRecipients(type, payload);
  const sk = `${envelope.occurredAt}#${envelope.id}`;
  const eventId = payload.eventId || 'n/a';

  let sent = 0;
  let duplicates = 0;
  const failures = [];
  for (const recipient of recipients) {
    try {
      const mail = render(type, {
        ...payload,
        userName: recipient.name,
        ticketCode: payload.ticketCode,
      });
      const outcome = await deliver({ recipient, type, eventId, sk, mail });
      if (outcome === 'sent') sent += 1;
      else duplicates += 1;
    } catch (err) {
      logger.error({ type, userId: recipient.userId, err: err.name }, 'delivery failed');
      failures.push(err);
    }
  }
  if (failures.length)
    throw new Error(`${failures.length} of ${recipients.length} deliveries failed`);
  return { type, sent, duplicates };
};

module.exports = { processEnvelope, resolveRecipients, deliver, envelopeSchema };
