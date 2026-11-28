// Mounted at /api/venues
const router = require('express').Router();
const controller = require('../controllers/venueController');
const schemas = require('../validators/venueValidator');
const { validate } = require('../middlewares/validateMiddleware');
const { validateObjectId } = require('../middlewares/validateObjectId');
const { protect } = require('../middlewares/authMiddleware');
const { authorizeRoles } = require('../middlewares/roleMiddleware');

const manager = [protect, authorizeRoles('organizer', 'admin')];

router.post('/', manager, validate(schemas.create), controller.create);
router.get('/', protect, validate(schemas.listQuery, 'query'), controller.list);
router.get('/:id', protect, validateObjectId(), controller.getOne);
router.put('/:id', manager, validateObjectId(), validate(schemas.update), controller.update);
router.delete('/:id', manager, validateObjectId(), controller.remove);

module.exports = router;
