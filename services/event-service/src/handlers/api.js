const serverless = require('serverless-http');
const { createApp } = require('../app');

let handler;

/** API Gateway (REST, Lambda proxy) entry point. The app is built once per cold start. */
exports.handler = async (event, context) => {
  handler ||= serverless(createApp());
  return handler(event, context);
};
