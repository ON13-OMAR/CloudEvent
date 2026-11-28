// Mounted at /api/reports
const router = require('express').Router();
const controller = require('../controllers/reportController');
const { validateObjectId } = require('../middlewares/validateObjectId');
const { protect } = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/roleMiddleware');

const manager = [protect, authorizeRoles('organizer', 'admin')];
const eventId = validateObjectId('eventId');

router.get('/admin/stats', protect, authorizeRoles('admin'), controller.adminStats);
router.get('/event/:eventId', manager, eventId, controller.eventReport);
router.get('/event/:eventId/csv', manager, eventId, controller.eventCsv);

module.exports = router;
