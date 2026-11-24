const {
  AdminAddUserToGroupCommand,
  AdminRemoveUserFromGroupCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  AdminUserGlobalSignOutCommand,
} = require('@aws-sdk/client-cognito-identity-provider');
const {
  AppError,
  User,
  ROLES,
  cognitoClient,
  getEnv,
  getPagination,
  paginated,
  logger,
} = require('@cloudevents/shared');
const { escapeRegex } = require('./text');

const publicUser = (u) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  role: u.role,
  status: u.status,
  createdAt: u.createdAt,
});

const loadUser = async (id) => {
  const user = await User.findById(id);
  if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
  return user;
};

const cognito = (Command, params) =>
  cognitoClient().send(
    new Command({ UserPoolId: getEnv(['COGNITO_USER_POOL_ID']).COGNITO_USER_POOL_ID, ...params }),
  );

/** Ends all sessions of a user; best effort (a failure must not undo the role/status change). */
const signOutEverywhere = (user) =>
  cognito(AdminUserGlobalSignOutCommand, { Username: user.email }).catch((err) =>
    logger.warn({ userId: String(user._id), err: err.message }, 'global sign-out failed'),
  );

/** `?role&status&q&page` user directory for admins. */
const listUsers = async (query) => {
  const filter = {};
  if (query.role) filter.role = query.role;
  if (query.status) filter.status = query.status;
  if (query.q) {
    const rx = new RegExp(escapeRegex(query.q), 'i');
    filter.$or = [{ name: rx }, { email: rx }];
  }
  const { skip, limit } = getPagination(query);
  const [items, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);
  return paginated(items.map(publicUser), total, query);
};

/**
 * Changes a user's role: Cognito group membership first (source of truth), then the Mongo mirror.
 * Admins cannot change their own role (409) so the last admin cannot demote themself by accident.
 * Existing sessions are ended so the new role applies at the next login.
 */
const changeRole = async (admin, id, role) => {
  const user = await loadUser(id);
  if (user.cognitoSub === admin.sub) {
    throw new AppError(409, 'SELF_ROLE_CHANGE', 'You cannot change your own role');
  }
  if (user.role !== role) {
    await cognito(AdminAddUserToGroupCommand, { Username: user.email, GroupName: role });
    const others = Object.values(ROLES).filter((r) => r !== role);
    for (const group of others) {
      await cognito(AdminRemoveUserFromGroupCommand, {
        Username: user.email,
        GroupName: group,
      }).catch(() => {});
    }
    user.role = role;
    await user.save();
    await signOutEverywhere(user);
  }
  return publicUser(user);
};

/** Enables/disables an account in Cognito (+ global sign-out when disabling) and in the mirror. */
const changeStatus = async (admin, id, status) => {
  const user = await loadUser(id);
  if (user.cognitoSub === admin.sub) {
    throw new AppError(409, 'SELF_STATUS_CHANGE', 'You cannot disable your own account');
  }
  if (user.status !== status) {
    if (status === 'disabled') {
      await cognito(AdminDisableUserCommand, { Username: user.email });
      await signOutEverywhere(user);
    } else {
      await cognito(AdminEnableUserCommand, { Username: user.email });
    }
    user.status = status;
    await user.save();
  }
  return publicUser(user);
};

module.exports = { listUsers, changeRole, changeStatus };
