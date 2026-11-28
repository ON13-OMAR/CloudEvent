// One cached MongoDB connection. A warm Lambda container reuses it between invocations.
const mongoose = require('mongoose');
const env = require('./env');
const logger = require('../utils/logger');

let pending = null;

async function connectDb(uri = env.mongoUri) {
  if (mongoose.connection.readyState === 1) return mongoose.connection;

  if (!pending) {
    pending = mongoose
      .connect(uri, { serverSelectionTimeoutMS: 5000 })
      .then(() => {
        logger.info('MongoDB connected');
        return mongoose.connection;
      })
      .finally(() => {
        // Forget the promise so a later call can retry or reconnect.
        pending = null;
      });
  }
  return pending;
}

async function disconnectDb() {
  await mongoose.disconnect();
}

module.exports = { connectDb, disconnectDb };
