const express = require('express');
const {
  authenticate,
  requireRole,
  validate,
  announcementLimiter,
  writeLimiter,
  ROLES,
} = require('@cloudevents/shared');
const controller = require('../controllers/notification.controller');
const v = require('../validators/notification.validator');

/**
 * All notification-service routes (mounted at /api). Chain: authenticate -> role -> limiter ->
 * validate -> controller; event ownership for announcements/reports is checked in the services.
 * @param {{verifyToken?: Function, limits?: object}} [opts]
 */
const apiRoutes = ({ verifyToken, limits = {} } = {}) => {
  const router = express.Router();
  const staff = requireRole(ROLES.ORGANIZER, ROLES.ADMIN);
  const admin = requireRole(ROLES.ADMIN);
  router.use(authenticate({ verifyToken }));

  router.post(
    '/events/:id/announcements',
    staff,
    announcementLimiter(limits.announcement),
    validate({ params: v.idParams, body: v.announcementBody }),
    controller.announce,
  );
  router.get(
    '/events/:id/report',
    staff,
    validate({ params: v.idParams, query: v.reportQuery }),
    controller.report,
  );
  router.get(
    '/notifications/me',
    validate({ query: v.notificationsQuery }),
    controller.myNotifications,
  );

  router.get('/admin/stats', admin, controller.stats);
  router.get('/admin/users', admin, validate({ query: v.adminUsersQuery }), controller.users);
  router.patch(
    '/admin/users/:id/role',
    admin,
    writeLimiter(limits.write),
    validate({ params: v.idParams, body: v.roleBody }),
    controller.changeRole,
  );
  router.patch(
    '/admin/users/:id/status',
    admin,
    writeLimiter(limits.write),
    validate({ params: v.idParams, body: v.statusBody }),
    controller.changeStatus,
  );
  router.get('/admin/audit', admin, validate({ query: v.auditQuery }), controller.audit);
  return router;
};

module.exports = { apiRoutes };
