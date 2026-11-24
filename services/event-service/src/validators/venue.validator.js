const { z } = require('zod');
const { safeText, objectId, paginationQuery } = require('@cloudevents/shared');

const venueBody = z
  .object({
    name: safeText(2, 120),
    address: safeText(5, 300),
    maxCapacity: z.number().int().min(1).max(100000),
    isOutdoor: z.boolean().default(false),
  })
  .strict();

const venueParams = z.object({ id: objectId });

const venueListQuery = z.object({
  city: safeText(1, 80).optional(),
  q: safeText(1, 100).optional(),
  ...paginationQuery,
});

module.exports = { venueBody, venueParams, venueListQuery };
