// Mounted at /api/auth
const router = require('express').Router();
const controller = require('../controllers/authController');
const schemas = require('../validators/authValidator');
const { validate } = require('../middlewares/validateMiddleware');
const { protect } = require('../middlewares/authMiddleware');

router.post('/signup', validate(schemas.signup), controller.signup);
router.post('/login', validate(schemas.login), controller.login);
router.get('/me', protect, controller.me);

module.exports = router;
