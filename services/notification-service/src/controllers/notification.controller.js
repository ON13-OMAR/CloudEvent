const { asyncHandler, ok, accepted, recordAudit, queryAudit } = require('@cloudevents/shared');
const announcementService = require('../services/announcement.service');
const reportService = require('../services/report.service');
const notificationService = require('../services/notification.service');
const statsService = require('../services/stats.service');
const adminUserService = require('../services/adminUser.service');

const announce = asyncHandler(async (req, res) => {
  const result = await announcementService.createAnnouncement(req.user, req.params.id, req.body);
  await recordAudit(req, {
    action: 'announcement_queued',
    resource: req.params.id,
    result: 'success',
    statusCode: 202,
  });
  return accepted(res, result);
});

const report = asyncHandler(async (req, res) => {
  if (req.query.format === 'csv') {
    const csv = await reportService.buildCsv(req.user, req.params.id);
    res.set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="report-${req.params.id}.csv"`,
      'X-Content-Type-Options': 'nosniff',
    });
    return res.status(200).send(csv);
  }
  return ok(res, await reportService.buildReport(req.user, req.params.id));
});

const myNotifications = asyncHandler(async (req, res) =>
  ok(res, await notificationService.listMine(req.user, req.query)),
);

const stats = asyncHandler(async (_req, res) => ok(res, await statsService.getStats()));

const users = asyncHandler(async (req, res) =>
  ok(res, await adminUserService.listUsers(req.query)),
);

const changeRole = asyncHandler(async (req, res) => {
  const user = await adminUserService.changeRole(req.user, req.params.id, req.body.role);
  await recordAudit(req, {
    action: `role_change_to_${user.role}`,
    resource: user.id,
    result: 'success',
    statusCode: 200,
  });
  return ok(res, user);
});

const changeStatus = asyncHandler(async (req, res) => {
  const user = await adminUserService.changeStatus(req.user, req.params.id, req.body.status);
  await recordAudit(req, {
    action: `account_${user.status}`,
    resource: user.id,
    result: 'success',
    statusCode: 200,
  });
  return ok(res, user);
});

const audit = asyncHandler(async (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const items = await queryAudit(date, { result: req.query.result, limit: req.query.limit });
  return ok(res, { date, items });
});

module.exports = {
  announce,
  report,
  myNotifications,
  stats,
  users,
  changeRole,
  changeStatus,
  audit,
};
