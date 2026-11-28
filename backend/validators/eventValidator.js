const Joi = require('joi');
const { objectId, dateOnly, time, pagination, search } = require('./common');

const CATEGORIES = ['academic', 'workshop', 'social', 'sports', 'career', 'other'];

const fields = {
  title: Joi.string().trim().min(3).max(120),
  description: Joi.string().trim().max(2000).allow(''),
  category: Joi.string().valid(...CATEGORIES),
  date: dateOnly,
  startTime: time,
  endTime: time,
  venueId: objectId,
  capacity: Joi.number().integer().min(1).max(100000),
};

// Rules that need the database or the clock (future date, end after start, conflicts)
// live in eventService.
const create = Joi.object({
  title: fields.title.required(),
  description: fields.description.default(''),
  category: fields.category.required(),
  date: fields.date.required(),
  startTime: fields.startTime.required(),
  endTime: fields.endTime.required(),
  venueId: fields.venueId.required(),
  capacity: fields.capacity.required(),
});

const update = Joi.object(fields).min(1);

const cancel = Joi.object({ reason: Joi.string().trim().max(500).allow('') });

const listQuery = Joi.object({
  q: search,
  category: fields.category,
  city: search,
  dateFrom: dateOnly,
  dateTo: dateOnly,
  mine: Joi.boolean().default(false),
  status: Joi.string().valid('draft', 'published', 'cancelled', 'completed'),
  sort: Joi.string().valid('date', '-date', 'title').default('date'),
  ...pagination,
}).custom((value, helpers) => {
  if (value.dateFrom && value.dateTo && value.dateTo < value.dateFrom) {
    return helpers.message('dateTo cannot be earlier than dateFrom');
  }
  return value;
});

module.exports = { create, update, cancel, listQuery };
