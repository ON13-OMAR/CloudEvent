// EventBridge (hourly) -> Lambda: reminder emails (Notification component).
const { runReminderJob } = require('../jobs/reminderJob');
const { connectDb } = require('../config/db');

exports.handler = async (event, context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  await connectDb();
  return runReminderJob();
};
