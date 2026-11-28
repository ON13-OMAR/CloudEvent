// Mounted at /api/users (admin only)
const router = require('express').Router();
const controller = require('../controllers/userController');
const schemas = require('../validators/userValidator');
const { validate } = require('../middlewares/validateMiddleware');
const { validateObjectId } = require('../middlewares/validateObjectId');
const { protect } = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/roleMiddleware');

// Middleware is listed per route so that unknown paths still answer 404, not 401.
const admin = [protect, authorizeRoles('admin')];

router.get('/', admin, validate(schemas.listQuery, 'query'), controller.list);
router.patch(
  '/:id/role',
  admin,
  validateObjectId(),
  validate(schemas.changeRole),
  controller.changeRole
);
router.patch(
  '/:id/status',
  admin,
  validateObjectId(),
  validate(schemas.changeStatus),
  controller.changeStatus
);

module.exports = router;
