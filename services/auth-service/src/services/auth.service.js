const {
  SignUpCommand,
  AdminConfirmSignUpCommand,
  AdminAddUserToGroupCommand,
  AdminDeleteUserCommand,
  InitiateAuthCommand,
} = require('@aws-sdk/client-cognito-identity-provider');
const { decodeJwt } = require('jose');
const {
  cognitoClient,
  getEnv,
  AppError,
  User,
  ROLES,
  roleFromGroups,
  recordAudit,
  logger,
} = require('@cloudevents/shared');

const cfg = () => getEnv(['COGNITO_CLIENT_ID', 'COGNITO_USER_POOL_ID']);
const publicUser = (u) => ({
  id: String(u._id),
  sub: u.cognitoSub,
  name: u.name,
  email: u.email,
  role: u.role,
  status: u.status,
});

/**
 * Registers a new attendee. Nobody can self-register as organizer/admin: the group is fixed here.
 * Cognito user -> confirm (Floci/dev has no e-mail verification) -> attendee group -> Mongo mirror.
 * If the Mongo write fails after Cognito succeeded, the Cognito user is deleted (compensation).
 *
 * @param {{name: string, email: string, password: string}} input validated input
 * @param {import('express').Request} req used for audit context
 */
const register = async ({ name, email, password }, req) => {
  const { COGNITO_CLIENT_ID, COGNITO_USER_POOL_ID } = cfg();
  const cognito = cognitoClient();
  let sub;
  try {
    const res = await cognito.send(
      new SignUpCommand({
        ClientId: COGNITO_CLIENT_ID,
        Username: email,
        Password: password,
        UserAttributes: [
          { Name: 'email', Value: email },
          { Name: 'name', Value: name },
        ],
      }),
    );
    sub = res.UserSub;
  } catch (err) {
    if (err.name === 'UsernameExistsException') {
      throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
    }
    if (err.name === 'InvalidPasswordException') {
      throw new AppError(400, 'WEAK_PASSWORD', 'Password does not meet the password policy');
    }
    if (err.name === 'InvalidParameterException') {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid registration details');
    }
    throw err;
  }

  try {
    await cognito.send(
      new AdminConfirmSignUpCommand({ UserPoolId: COGNITO_USER_POOL_ID, Username: email }),
    );
    await cognito.send(
      new AdminAddUserToGroupCommand({
        UserPoolId: COGNITO_USER_POOL_ID,
        Username: email,
        GroupName: ROLES.ATTENDEE,
      }),
    );
    const user = await User.create({ cognitoSub: sub, name, email, role: ROLES.ATTENDEE });
    await recordAudit(req, {
      action: 'register',
      result: 'success',
      statusCode: 201,
      actor: { sub, role: ROLES.ATTENDEE },
    });
    return publicUser(user);
  } catch (err) {
    await cognito
      .send(new AdminDeleteUserCommand({ UserPoolId: COGNITO_USER_POOL_ID, Username: email }))
      .catch((e) => logger.error({ err: e.message }, 'register compensation failed'));
    if (err.code === 11000) {
      throw new AppError(409, 'EMAIL_TAKEN', 'An account with this email already exists');
    }
    throw err;
  }
};

/**
 * Finds or creates the Mongo mirror of a Cognito user and keeps its role in sync with the groups.
 */
const syncUser = async ({ sub, email, name, role }) => {
  let user = await User.findOne({ cognitoSub: sub });
  if (!user) user = await User.findOne({ email });
  if (!user) {
    return User.create({ cognitoSub: sub, email, name, role });
  }
  user.cognitoSub = sub;
  user.role = role;
  return user.save();
};

/**
 * Logs a user in with email + password. Failures are logged (event=login_failed) and audited.
 * Wrong credentials and unknown users give the same generic 401 (no account enumeration).
 *
 * @returns {Promise<{accessToken: string, idToken: string, refreshToken: string, expiresIn: number, user: object}>}
 */
const login = async ({ email, password }, req) => {
  const fail = async (status, code, message) => {
    logger.warn({ event: 'login_failed', requestId: req.id, ip: req.ip, code }, 'login failed');
    await recordAudit(req, { action: 'login', result: 'failed', statusCode: status });
    throw new AppError(status, code, message);
  };

  let result;
  try {
    const res = await cognitoClient().send(
      new InitiateAuthCommand({
        AuthFlow: 'USER_PASSWORD_AUTH',
        ClientId: cfg().COGNITO_CLIENT_ID,
        AuthParameters: { USERNAME: email, PASSWORD: password },
      }),
    );
    result = res.AuthenticationResult;
  } catch (err) {
    if (
      ['NotAuthorizedException', 'UserNotFoundException', 'UserNotConfirmedException'].includes(
        err.name,
      )
    ) {
      if (/disabled/i.test(err.message)) {
        return fail(403, 'ACCOUNT_DISABLED', 'This account has been disabled');
      }
      return fail(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    throw err;
  }
  if (!result?.AccessToken) return fail(401, 'INVALID_CREDENTIALS', 'Invalid email or password');

  const claims = decodeJwt(result.AccessToken); // came straight from Cognito over the SDK
  const role = roleFromGroups(claims['cognito:groups']);
  if (!role) return fail(403, 'NO_ROLE', 'Account has no role assigned');
  const idClaims = result.IdToken ? decodeJwt(result.IdToken) : {};

  const user = await syncUser({
    sub: claims.sub,
    email,
    name: idClaims.name || email.split('@')[0],
    role,
  });
  if (user.status === 'disabled') {
    return fail(403, 'ACCOUNT_DISABLED', 'This account has been disabled');
  }

  await recordAudit(req, {
    action: 'login',
    result: 'success',
    statusCode: 200,
    actor: { sub: claims.sub, role },
  });
  return {
    accessToken: result.AccessToken,
    idToken: result.IdToken,
    refreshToken: result.RefreshToken,
    expiresIn: result.ExpiresIn,
    user: publicUser(user),
  };
};

/** Exchanges a refresh token for fresh access/id tokens. */
const refresh = async ({ refreshToken }, req) => {
  try {
    const res = await cognitoClient().send(
      new InitiateAuthCommand({
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        ClientId: cfg().COGNITO_CLIENT_ID,
        AuthParameters: { REFRESH_TOKEN: refreshToken },
      }),
    );
    const r = res.AuthenticationResult;
    return { accessToken: r.AccessToken, idToken: r.IdToken, expiresIn: r.ExpiresIn };
  } catch (err) {
    if (err.name === 'NotAuthorizedException' || err.name === 'TypeError') {
      await recordAudit(req, { action: 'refresh', result: 'failed', statusCode: 401 });
      throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired');
    }
    throw err;
  }
};

/** Profile of the authenticated caller. The role is the one from the verified token. */
const me = async (authUser) => {
  const user = await User.findOne({ cognitoSub: authUser.sub });
  if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User profile not found');
  return { ...publicUser(user), role: authUser.role };
};

module.exports = { register, login, refresh, me };
