const Joi = require('joi');
const { pagination, search } = require('./common');

const fields = {
  name: Joi.string().trim().min(2).max(100),
  address: Joi.string().trim().min(5).max(200),
  city: Joi.string().trim().min(2).max(60),
  maxCapacity: Joi.number().integer().min(1).max(100000),
};

const create = Joi.object({
  name: fields.name.required(),
  address: fields.address.required(),
  city: fields.city.required(),
  maxCapacity: fields.maxCapacity.required(),
});

// Any subset of the fields, but at least one.
const update = Joi.object(fields).min(1);

const listQuery = Joi.object({
  q: search,
  city: search,
  ...pagination,
});

module.exports = { create, update, listQuery };
