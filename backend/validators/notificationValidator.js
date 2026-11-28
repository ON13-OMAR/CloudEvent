const Joi = require('joi');
const { objectId, pagination } = require('./common');

const announce = Joi.object({
  eventId: objectId.required(),
  // Line breaks are not allowed in an email subject.
  subject: Joi.string()
    .trim()
    .min(3)
    .max(150)
    .pattern(/^[^\r\n]+$/)
    .required()
    .messages({ 'string.pattern.base': 'subject must be a single line' }),
  message: Joi.string().trim().min(1).max(2000).required(),
});

const listQuery = Joi.object({
  type: Joi.string().valid(
    'confirmation',
    'waitlist',
    'promoted',
    'cancellation',
    'event_updated',
    'event_cancelled',
    'reminder',
    'announcement'
  ),
  status: Joi.string().valid('sent', 'failed'),
  ...pagination,
});

module.exports = { announce, listQuery };
