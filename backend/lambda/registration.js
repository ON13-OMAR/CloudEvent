// API Gateway -> Lambda entry for the Registration & Ticketing component.
const serverless = require('serverless-http');
const { createApp } = require('../app');
const { connectDb } = require('../config/db');

const serverlessHandler = serverless(createApp({ mount: ['registrations'] }));

exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  await connectDb();
  return serverlessHandler(event, context);
};
