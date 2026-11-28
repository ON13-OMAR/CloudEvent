// API Gateway -> Lambda entry for the Event component (venues, events, banners, weather).
const serverless = require('serverless-http');
const { createApp } = require('../app');
const { connectDb } = require('../config/db');

const serverlessHandler = serverless(createApp({ mount: ['events'] }));

exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  await connectDb();
  return serverlessHandler(event, context);
};
