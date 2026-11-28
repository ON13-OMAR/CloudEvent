const userService = require('../services/userService');
const asyncHandler = require('../utils/asyncHandler');
const { success, paginated } = require('../utils/response');

const list = asyncHandler(async (req, res) => {
  const { items, pagination } = await userService.listUsers(req.query);
  paginated(res, items, pagination);
});

const changeRole = asyncHandler(async (req, res) => {
  const user = await userService.changeRole(req.user, req.params.id, req.body.role);
  success(res, user, 200, 'Role updated');
});

const changeStatus = asyncHandler(async (req, res) => {
  const user = await userService.changeStatus(req.user, req.params.id, req.body.isActive);
  success(res, user, 200, 'Status updated');
});

module.exports = { list, changeRole, changeStatus };
