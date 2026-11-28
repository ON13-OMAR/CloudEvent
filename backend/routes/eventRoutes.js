// Mounted at /api/events
const router = require('express').Router();
const controller = require('../controllers/eventController');
const schemas = require('../validators/eventValidator');
const { validate } = require('../middlewares/validateMiddleware');
const { validateObjectId } = require('../middlewares/validateObjectId');
const { protect } = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/roleMiddleware');
const { uploadSingleImage } = require('../middlewares/uploadMiddleware');

// Ownership (organizer may only manage own events) is checked in the service.
const manager = [protect, authorizeRoles('organizer', 'admin')];
const id = validateObjectId();

router.post('/', manager, validate(schemas.create), controller.create);
router.get('/', protect, validate(schemas.listQuery, 'query'), controller.list);
router.get('/:id', protect, id, controller.getOne);
router.put('/:id', manager, id, validate(schemas.update), controller.update);
router.patch('/:id/publish', manager, id, controller.publish);
router.patch('/:id/cancel', manager, id, validate(schemas.cancel), controller.cancel);
router.delete('/:id', manager, id, controller.remove);
router.post('/:id/banner', manager, id, uploadSingleImage('banner'), controller.uploadBanner);
router.get('/:id/weather', protect, id, controller.weather);

module.exports = router;
