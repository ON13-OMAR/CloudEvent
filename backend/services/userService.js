// Users module: admin user management, plus lookups other components need.
const User = require('../models/User');
const ApiError = require('../utils/ApiError');
const { getPagination, buildMeta, escapeRegex } = require('../utils/pagination');

// Case-insensitive "contains" search on name or email.
function nameOrEmail(q) {
  const pattern = new RegExp(escapeRegex(q), 'i');
  return [{ name: pattern }, { email: pattern }];
}

async function listUsers(query) {
  const filter = {};
  if (query.q) filter.$or = nameOrEmail(query.q);
  if (query.role) filter.role = query.role;
  if (query.isActive !== undefined) filter.isActive = query.isActive;

  const page = getPagination(query);
  const [items, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1, _id: -1 }).skip(page.skip).limit(page.limit).lean(),
    User.countDocuments(filter),
  ]);
  return { items, pagination: buildMeta(page, total) };
}

async function updateUser(userId, changes) {
  const user = await User.findByIdAndUpdate(userId, changes, {
    new: true,
    runValidators: true,
  }).lean();
  if (!user) throw ApiError.notFound('User not found');
  return user;
}

async function changeRole(actor, userId, role) {
  if (actor.id === userId) throw ApiError.badRequest('You cannot change your own role');
  return updateUser(userId, { role });
}

async function changeStatus(actor, userId, isActive) {
  if (actor.id === userId && !isActive) {
    throw ApiError.badRequest('You cannot disable your own account');
  }
  return updateUser(userId, { isActive });
}

// ---- Used by other components ----

// Map of id -> { _id, name, email }
async function getUsersByIds(ids) {
  const users = await User.find({ _id: { $in: ids } })
    .select('name email')
    .lean();
  return new Map(users.map((u) => [String(u._id), u]));
}

async function findIdsByNameOrEmail(q) {
  const users = await User.find({ $or: nameOrEmail(q) })
    .select('_id')
    .lean();
  return users.map((u) => u._id);
}

// { admin: 1, organizer: 2, attendee: 5 }
async function countByRole() {
  const rows = await User.aggregate([{ $group: { _id: '$role', count: { $sum: 1 } } }]);
  const counts = Object.fromEntries(User.ROLES.map((role) => [role, 0]));
  rows.forEach((row) => {
    counts[row._id] = row.count;
  });
  return counts;
}

module.exports = {
  listUsers,
  changeRole,
  changeStatus,
  getUsersByIds,
  findIdsByNameOrEmail,
  countByRole,
};
