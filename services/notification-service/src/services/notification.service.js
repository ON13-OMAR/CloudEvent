const repo = require('../repositories/notification.repository');

const toDto = (n) => ({
  id: n.sk,
  type: n.type,
  eventId: n.eventId,
  subject: n.subject,
  status: n.status,
  createdAt: n.createdAt,
});

/**
 * The caller's own notifications (newest first, cursor pagination). The partition key is the
 * caller's Cognito sub, so one user can never read another user's notifications.
 * @param {{sub: string}} user
 * @param {{limit?: number, nextToken?: string}} query
 */
const listMine = async (user, query) => {
  const { items, nextToken } = await repo.listForUser(user.sub, query);
  return { items: items.map(toDto), pageSize: query.limit, nextToken };
};

module.exports = { listMine, toDto };
