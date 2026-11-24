const { z } = require('zod');
const { objectId, safeText, paginationQuery } = require('@cloudevents/shared');
const { STATUSES } = require('../models/registration.model');
const { TICKET_PATTERN } = require('../utils/rules');

const idParams = z.object({ id: objectId });

const myListQuery = z.object({
  status: z.enum(STATUSES).optional(),
  upcoming: z
    .enum(['true', 'false'])
    .transform((v) => v === 'true')
    .optional(),
  ...paginationQuery,
});

const eventListQuery = z.object({ status: z.enum(STATUSES).optional(), ...paginationQuery });

const checkinBody = z
  .object({
    ticketCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(TICKET_PATTERN, 'Ticket code must look like CE-XXXX-XXXX'),
  })
  .strict();

const feedbackBody = z
  .object({
    rating: z.number().int().min(1).max(5),
    comment: safeText(0, 500).default(''),
  })
  .strict();

module.exports = { idParams, myListQuery, eventListQuery, checkinBody, feedbackBody };
