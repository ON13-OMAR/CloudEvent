const Joi = require('joi');
const { objectId, pagination } = require('./common');

const create = Joi.object({
  eventId: objectId.required(),
  rating: Joi.number().integer().min(1).max(5).required(),
  comment: Joi.string().trim().max(500).allow('').default(''),
});

const listQuery = Joi.object({ ...pagination });

module.exports = { create, listQuery };
