const notificationService = require('../services/notificationService');
const asyncHandler = require('../utils/asyncHandler');
const { success, paginated } = require('../utils/response');

const announce = asyncHandler(async (req, res) => {
  const result = await notificationService.announce(req.user, req.body);
  success(res, result, 202, 'Announcement accepted');
});

const listForEvent = asyncHandler(async (req, res) => {
  const { items, pagination } = await notificationService.listForEvent(
    req.user,
    req.params.eventId,
    req.query
  );
  paginated(res, items, pagination);
});

const runReminders = asyncHandler(async (req, res) => {
  success(res, await notificationService.runReminders(), 200, 'Reminder job finished');
});

module.exports = { announce, listForEvent, runReminders };
