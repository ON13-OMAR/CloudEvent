const { z } = require('zod');
const { objectId, safeText, paginationQuery, ROLES } = require('@cloudevents/shared');

const idParams = z.object({ id: objectId });

const announcementBody = z.object({ subject: safeText(3, 120), body: safeText(1, 2000) }).strict();

const reportQuery = z.object({ format: z.enum(['json', 'csv']).default('json') });

const notificationsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  nextToken: z.string().max(1000).optional(),
});

const adminUsersQuery = z.object({
  role: z.enum(Object.values(ROLES)).optional(),
  status: z.enum(['active', 'disabled']).optional(),
  q: safeText(1, 100).optional(),
  ...paginationQuery,
});

const roleBody = z.object({ role: z.enum(Object.values(ROLES)) }).strict();
const statusBody = z.object({ status: z.enum(['active', 'disabled']) }).strict();

const auditQuery = z.object({
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
    .optional(),
  result: z.enum(['success', 'denied', 'failed']).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

module.exports = {
  idParams,
  announcementBody,
  reportQuery,
  notificationsQuery,
  adminUsersQuery,
  roleBody,
  statusBody,
  auditQuery,
};
