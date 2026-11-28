// The single success envelope used by every endpoint.
function success(res, data, status = 200, message, pagination) {
  const body = { success: true };
  if (message) body.message = message;
  body.data = data;
  if (pagination) body.pagination = pagination;
  return res.status(status).json(body);
}

function paginated(res, data, pagination, message) {
  return success(res, data, 200, message, pagination);
}

function noContent(res) {
  return res.status(204).end();
}

module.exports = { success, paginated, noContent };
