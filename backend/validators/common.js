// Joi building blocks shared by the resource validators.
const Joi = require('joi');
const { isRealDate } = require('../utils/dateTime');

const objectId = Joi.string()
  .pattern(/^[a-f\d]{24}$/i)
  .messages({ 'string.pattern.base': '{{#label}} must be a 24 character hex id' });

// A calendar day written as YYYY-MM-DD.
const dateOnly = Joi.string()
  .pattern(/^\d{4}-\d{2}-\d{2}$/)
  .custom((value, helpers) => (isRealDate(value) ? value : helpers.error('any.invalid')))
  .messages({
    'string.pattern.base': '{{#label}} must use the format YYYY-MM-DD',
    'any.invalid': '{{#label}} is not a real date',
  });

const time = Joi.string()
  .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
  .messages({ 'string.pattern.base': '{{#label}} must use the 24 hour format HH:mm' });

// page and limit for every list endpoint.
const pagination = {
  page: Joi.number().integer().min(1).max(100000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(10),
};

const search = Joi.string().trim().max(100).allow('');

module.exports = { objectId, dateOnly, time, pagination, search };
