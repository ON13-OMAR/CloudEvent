// Shared page/limit arithmetic. Joi has already validated the numbers.
function getPagination({ page = 1, limit = 10 } = {}) {
  return { page, limit, skip: (page - 1) * limit };
}

function buildMeta({ page, limit }, total) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

// Makes user text safe to put inside a regular expression (prevents regex injection).
function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = { getPagination, buildMeta, escapeRegex };
