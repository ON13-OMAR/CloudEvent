const { generateKeyPair, SignJWT } = require('jose');
const { createCognitoVerifier } = require('@cloudevents/shared');

const ISSUER = 'http://floci:4566/us-east-1_test';
const CLIENT_ID = 'test-client';

/** Creates a throwaway RSA key pair plus a verifier that trusts it (stands in for Cognito's JWKS). */
const createTestAuth = async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const verifyToken = createCognitoVerifier({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    jwks: publicKey,
  });

  const sign = ({
    sub = 'user-1',
    groups = ['attendee'],
    tokenUse = 'access',
    clientId = CLIENT_ID,
    issuer = ISSUER,
    exp = Math.floor(Date.now() / 1000) + 3600,
    key = privateKey,
    ...extra
  } = {}) =>
    new SignJWT({
      token_use: tokenUse,
      client_id: clientId,
      'cognito:groups': groups,
      username: `${sub}@example.com`,
      ...extra,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setSubject(sub)
      .setIssuer(issuer)
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(key);

  return {
    verifyToken,
    sign,
    generateOtherKey: async () => (await generateKeyPair('RS256')).privateKey,
  };
};

module.exports = { createTestAuth, ISSUER, CLIENT_ID };
