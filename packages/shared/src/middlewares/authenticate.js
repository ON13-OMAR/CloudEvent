const { createRemoteJWKSet, jwtVerify } = require('jose');
const { getEnv } = require('../config/env');
const { AppError } = require('../utils/AppError');
const { recordAudit } = require('../utils/audit');
const { ROLE_PRECEDENCE } = require('../constants/roles');

/**
 * Builds a Cognito access-token verifier. Checks signature (RS256 via JWKS), issuer, expiry,
 * token_use === 'access' and client_id.
 *
 * @param {{issuer: string, clientId: string, jwks: Function|object}} opts jwks = remote key set or a key (tests)
 * @returns {(token: string) => Promise<object>} resolves to the JWT payload or throws
 */
const createCognitoVerifier =
  ({ issuer, clientId, jwks }) =>
  async (token) => {
    const { payload } = await jwtVerify(token, jwks, { issuer, algorithms: ['RS256'] });
    if (payload.token_use !== 'access') throw new Error('token_use must be access');
    if (payload.client_id !== clientId) throw new Error('client_id mismatch');
    return payload;
  };

let defaultVerifier;

/** Verifier configured from the environment (Floci JWKS: <issuer>/.well-known/jwks.json). */
const envVerifier = () => {
  if (!defaultVerifier) {
    const env = getEnv(['COGNITO_ISSUER', 'COGNITO_CLIENT_ID']);
    const jwksUrl = env.COGNITO_JWKS_URL || `${env.COGNITO_ISSUER}/.well-known/jwks.json`;
    defaultVerifier = createCognitoVerifier({
      issuer: env.COGNITO_ISSUER,
      clientId: env.COGNITO_CLIENT_ID,
      jwks: createRemoteJWKSet(new URL(jwksUrl), {
        timeoutDuration: 3000,
        cooldownDuration: 30000,
      }),
    });
  }
  return defaultVerifier;
};

/**
 * Picks the highest-privilege app role from cognito:groups. The role never comes from the client.
 * @param {string[]} [groups]
 * @returns {string|undefined}
 */
const roleFromGroups = (groups = []) => ROLE_PRECEDENCE.find((r) => groups.includes(r));

/**
 * Express middleware: verifies the Bearer token and sets req.user = { sub, email, role, groups }.
 * 401 for a missing/invalid/expired token, 403 NO_ROLE when the user belongs to no known group.
 *
 * @param {{verifyToken?: (token: string) => Promise<object>}} [opts]
 */
const authenticate = ({ verifyToken } = {}) => {
  const deny = async (req, next, code, message) => {
    await recordAudit(req, { action: 'authenticate', result: 'denied', statusCode: 401 });
    next(new AppError(401, code, message));
  };

  return async (req, _res, next) => {
    const header = req.get('authorization') || '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      return deny(req, next, 'UNAUTHENTICATED', 'Authentication required');
    }
    let payload;
    try {
      payload = await (verifyToken || envVerifier())(token);
    } catch {
      return deny(req, next, 'INVALID_TOKEN', 'Invalid or expired token');
    }
    const groups = payload['cognito:groups'] || [];
    const role = roleFromGroups(groups);
    if (!role) {
      await recordAudit(req, {
        action: 'authenticate',
        result: 'denied',
        statusCode: 403,
        actor: { sub: payload.sub },
      });
      return next(new AppError(403, 'NO_ROLE', 'Account has no role assigned'));
    }
    req.user = { sub: payload.sub, email: payload.email || payload.username, role, groups };
    return next();
  };
};

module.exports = { authenticate, createCognitoVerifier, roleFromGroups };
