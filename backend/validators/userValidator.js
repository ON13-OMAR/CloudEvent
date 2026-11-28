const Joi = require('joi');
const { pagination, search } = require('./common');

const role = Joi.string().valid('admin', 'organizer', 'attendee');

const listQuery = Joi.object({
  q: search,
  role,
  isActive: Joi.boolean(),
  ...pagination,
});

const changeRole = Joi.object({ role: role.required() });

const changeStatus = Joi.object({ isActive: Joi.boolean().required() });

module.exports = { listQuery, changeRole, changeStatus };
