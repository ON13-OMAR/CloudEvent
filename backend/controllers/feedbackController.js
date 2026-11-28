const feedbackService = require('../services/feedbackService');
const asyncHandler = require('../utils/asyncHandler');
const { success, paginated } = require('../utils/response');

const create = asyncHandler(async (req, res) => {
  const feedback = await feedbackService.submitFeedback(req.user, req.body);
  success(res, feedback, 201, 'Thank you for your feedback');
});

const listForEvent = asyncHandler(async (req, res) => {
  const { data, pagination } = await feedbackService.listForEvent(
    req.user,
    req.params.eventId,
    req.query
  );
  paginated(res, data, pagination);
});

module.exports = { create, listForEvent };
