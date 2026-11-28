// EventBridge (hourly) -> Lambda: marks finished events as completed (Event component).
const eventService = require('../services/eventService');
const { connectDb } = require('../config/db');
const logger = require('../utils/logger');

exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  await connectDb();
  const completed = await eventService.markCompletedEvents();
  logger.info('Marked finished events as completed', { completed });
  return { completed };
};
