const mongoose = require('mongoose');
const { getEnv } = require('../config/env');
const { getSecret } = require('../config/secrets');

let connecting;

/**
 * Opens (or reuses) the Mongoose connection. The promise is cached so warm Lambda invocations
 * reuse the connection instead of reconnecting.
 * @param {string} uri MongoDB connection string
 */
const connect = (uri) => {
  if (!connecting) {
    mongoose.set('strictQuery', true);
    connecting = mongoose
      .connect(uri, { serverSelectionTimeoutMS: 5000, maxPoolSize: 5 })
      .catch((err) => {
        connecting = undefined;
        throw err;
      });
  }
  return connecting;
};

/** Connects using the URI stored in Secrets Manager (name from MONGO_URI_SECRET_NAME). */
const connectFromSecret = async () => connect(await getSecret(getEnv().MONGO_URI_SECRET_NAME));

const disconnect = async () => {
  connecting = undefined;
  await mongoose.disconnect();
};

module.exports = { connect, connectFromSecret, disconnect };
