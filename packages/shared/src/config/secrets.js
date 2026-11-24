const { GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
const { secretsClient } = require('./aws');

const cache = new Map();

/**
 * Loads a secret by NAME from Secrets Manager and caches it for the life of the Lambda container.
 * Lambdas only ever receive secret names in env vars - never values.
 * @param {string} name secret name, e.g. cloudevents/mongo-uri
 * @returns {Promise<string>}
 */
const getSecret = async (name) => {
  if (!cache.has(name)) {
    const res = await secretsClient().send(new GetSecretValueCommand({ SecretId: name }));
    cache.set(name, res.SecretString);
  }
  return cache.get(name);
};

const clearSecretCache = () => cache.clear();

module.exports = { getSecret, clearSecretCache };
