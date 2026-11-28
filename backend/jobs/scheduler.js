// Hourly background jobs for the long-running local server.
// Lambda containers freeze between requests, so cron is disabled there.
const cron = require('node-cron');
const { runReminderJob } = require('./reminderJob');
const eventService = require('../services/eventService');
const logger = require('../utils/logger');

// A failing job is logged and tried again at the next hour.
const safely = (name, job) => async () => {
  try {
    await job();
  } catch (err) {
    logger.error(`Scheduled job "${name}" failed`, { error: err.message });
  }
};

const JOBS = [
  { name: 'reminders', schedule: '0 * * * *', job: () => runReminderJob() },
  {
    name: 'mark-completed',
    schedule: '5 * * * *',
    job: async () => {
      const completed = await eventService.markCompletedEvents();
      logger.info('Marked finished events as completed', { completed });
    },
  },
];

function startScheduler() {
  if (process.env.AWS_LAMBDA_FUNCTION_NAME) return [];

  logger.info('Scheduler started', { jobs: JOBS.map((j) => j.name) });
  return JOBS.map(({ name, schedule, job }) => cron.schedule(schedule, safely(name, job)));
}

module.exports = { startScheduler, safely, JOBS };
