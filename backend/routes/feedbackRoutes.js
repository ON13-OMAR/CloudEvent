// Mounted at /api/feedback
const router = require('express').Router();
const controller = require('../controllers/feedbackController');
const schemas = require('../validators/feedbackValidator');
const { validate } = require('../middlewares/validateMiddleware');
const { validateObjectId } = require('../middlewares/validateObjectId');
const { protect } = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/roleMiddleware');

router.post(
  '/',
  protect,
  authorizeRoles('attendee'),
  validate(schemas.create),
  controller.create
);
router.get(
  '/event/:eventId',
  protect,
  authorizeRoles('organizer', 'admin'),
  validateObjectId('eventId'),
  validate(schemas.listQuery, 'query'),
  controller.listForEvent
);

module.exports = router;
