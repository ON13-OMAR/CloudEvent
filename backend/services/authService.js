// Auth module: sign-up, log-in and JWT handling.
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const env = require('../config/env');
const ApiError = require('../utils/ApiError');

const SALT_ROUNDS = 10;
// Compared against when the email is unknown, so both failures take about the same time.
const DUMMY_HASH = bcrypt.hashSync('no-such-user-password', SALT_ROUNDS);

const hashPassword = (password) => bcrypt.hash(password, SALT_ROUNDS);

function signToken(user) {
  return jwt.sign({ sub: String(user._id), role: user.role }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
    algorithm: 'HS256',
  });
}

async function signup({ name, email, password, role = 'attendee' }) {
  if (role === 'admin') throw ApiError.badRequest('The admin role cannot be self-assigned');
  if (await User.exists({ email })) throw ApiError.conflict('An account with this email exists');

  // The unique index still protects against two simultaneous sign-ups (409 as well).
  const user = await User.create({
    name,
    email,
    role,
    passwordHash: await hashPassword(password),
  });
  return { user: user.toJSON(), token: signToken(user) };
}

async function login({ email, password }) {
  const user = await User.findOne({ email }).select('+passwordHash');
  const matches = await bcrypt.compare(password, user ? user.passwordHash : DUMMY_HASH);

  // One message for both cases, so attackers cannot discover which emails exist.
  if (!user || !matches) throw ApiError.unauthorized('Invalid email or password');
  if (!user.isActive) throw ApiError.forbidden('This account has been disabled');

  return { user: user.toJSON(), token: signToken(user) };
}

// Used by the protect middleware: token -> current user from the database.
async function authenticate(token) {
  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret, { algorithms: ['HS256'] });
  } catch {
    throw ApiError.unauthorized('Invalid or expired token');
  }

  const user = await User.findById(payload.sub).lean();
  if (!user) throw ApiError.unauthorized('The account for this token no longer exists');
  if (!user.isActive) throw ApiError.forbidden('This account has been disabled');

  // The role comes from the database, so role changes apply immediately.
  return { id: String(user._id), name: user.name, email: user.email, role: user.role };
}

module.exports = { signup, login, authenticate, signToken, hashPassword };
