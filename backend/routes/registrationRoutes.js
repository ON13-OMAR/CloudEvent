// Mounted at /api/registrations
const router = require('express').Router();
const controller = require('../controllers/registrationController');
const schemas = require('../validators/registrationValidator');
const { validate } = require('../middlewares/validateMiddleware');
const { validateObjectId } = require('../middlewares/validateObjectId');
const { protect } = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/roleMiddleware');

const manager = [protect, authorizeRoles('organizer', 'admin')];
const eventId = validateObjectId('eventId');

router.post(
  '/',
  protect,
  authorizeRoles('attendee'),
  validate(schemas.create),
  controller.create
);
router.get('/me', protect, validate(schemas.myQuery, 'query'), controller.listMine);
router.get(
  '/event/:eventId',
  manager,
  eventId,
  validate(schemas.eventQuery, 'query'),
  controller.listForEvent
);
router.get('/event/:eventId/waitlist', manager, eventId, controller.waitlist);
router.get(
  '/ticket/:ticketCode',
  manager,
  validate(schemas.ticketParams, 'params'),
  controller.getByTicket
);
router.patch('/:id/cancel', protect, validateObjectId(), controller.cancel);
router.patch('/:id/check-in', manager, validateObjectId(), controller.checkIn);

module.exports = router;
