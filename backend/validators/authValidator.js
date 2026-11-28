const Joi = require('joi');

// The TLD list check is off so that local addresses such as user@cloudevents.test work.
const email = Joi.string().trim().lowercase().email({ tlds: false }).max(254);

// bcrypt only reads the first 72 bytes, so longer passwords are rejected.
const password = Joi.string()
  .min(8)
  .max(72)
  .pattern(/[A-Za-z]/, 'letter')
  .pattern(/\d/, 'number')
  .messages({ 'string.pattern.name': '{{#label}} must contain at least one {{#name}}' });

const signup = Joi.object({
  name: Joi.string().trim().min(2).max(60).required(),
  email: email.required(),
  password: password.required(),
  // "admin" can never be chosen at sign-up.
  role: Joi.string().valid('attendee', 'organizer').default('attendee'),
});

const login = Joi.object({
  email: email.required(),
  password: Joi.string().max(72).required(),
});

module.exports = { signup, login, email, password };
