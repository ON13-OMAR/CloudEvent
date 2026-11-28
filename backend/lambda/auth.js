// API Gateway -> Lambda entry for the shared Auth/Users module.
const serverless = require('serverless-http');
const { createApp } = require('../app');
const { connectDb } = require('../config/db');

const serverlessHandler = serverless(createApp({ mount: ['auth'] }));

exports.handler = async (event, context) => {
  // Return as soon as the response is ready; keep the DB connection for the next call.
  context.callbackWaitsForEmptyEventLoop = false;
  await connectDb();
  return serverlessHandler(event, context);
};
