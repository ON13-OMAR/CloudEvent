// Mounted at /api/notifications
const router = require('express').Router();
const controller = require('../controllers/notificationController');
const schemas = require('../validators/notificationValidator');
const { validate } = require('../middlewares/validateMiddleware');
const { validateObjectId } = require('../middlewares/validateObjectId');
const { protect } = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/roleMiddleware');

const manager = [protect, authorizeRoles('organizer', 'admin')];

router.post('/announce', manager, validate(schemas.announce), controller.announce);
router.get(
  '/event/:eventId',
  manager,
  validateObjectId('eventId'),
  validate(schemas.listQuery, 'query'),
  controller.listForEvent
);
router.post('/reminders/run', protect, authorizeRoles('admin'), controller.runReminders);

module.exports = router;
