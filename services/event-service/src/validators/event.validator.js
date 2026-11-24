const { z } = require('zod');
const { safeText, objectId, paginationQuery } = require('@cloudevents/shared');
const { CATEGORIES } = require('../models/event.model');

const isoDate = z
  .string()
  .datetime({ offset: true })
  .transform((s) => new Date(s));

const eventBody = z
  .object({
    title: safeText(3, 120),
    description: safeText(0, 2000).default(''),
    category: z.enum(CATEGORIES),
    startAt: isoDate,
    endAt: isoDate,
    venueId: objectId,
    capacity: z.number().int().min(1).max(100000),
  })
  .strict();

const eventParams = z.object({ id: objectId });

const statusBody = z.object({ status: z.enum(['published', 'cancelled', 'completed']) }).strict();

const eventListQuery = z.object({
  q: safeText(1, 100).optional(),
  category: z.enum(CATEGORIES).optional(),
  city: safeText(1, 80).optional(),
  status: z.enum(['draft', 'published', 'cancelled', 'completed']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  sort: z.enum(['startAt', '-startAt', 'createdAt', '-createdAt']).default('startAt'),
  ...paginationQuery,
});

const ALLOWED_BANNER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_BANNER_BYTES = 2 * 1024 * 1024;

const uploadUrlBody = z.object({ contentType: z.enum(ALLOWED_BANNER_TYPES) }).strict();
const confirmBannerBody = z.object({ key: z.string().min(10).max(200) }).strict();

module.exports = {
  eventBody,
  eventParams,
  statusBody,
  eventListQuery,
  uploadUrlBody,
  confirmBannerBody,
  ALLOWED_BANNER_TYPES,
  MAX_BANNER_BYTES,
};
