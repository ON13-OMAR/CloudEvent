const Joi = require('joi');
const { objectId, pagination, search } = require('./common');

const status = Joi.string().valid('confirmed', 'waiting', 'cancelled', 'checked-in');

const create = Joi.object({ eventId: objectId.required() });

const myQuery = Joi.object({ status, ...pagination });

const eventQuery = Joi.object({ status, q: search, ...pagination });

const ticketParams = Joi.object({
  ticketCode: Joi.string()
    .uppercase()
    .pattern(/^CE-[A-Z0-9]{8}$/)
    .required()
    .messages({ 'string.pattern.base': 'ticketCode must look like CE-XXXXXXXX' }),
});

module.exports = { create, myQuery, eventQuery, ticketParams };
