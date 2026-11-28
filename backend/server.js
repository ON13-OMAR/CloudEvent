// Local entry point: connect to the database, start the API and the scheduled jobs.
const logger = require('./utils/logger');

let env;
try {
  env = require('./config/env');
} catch (err) {
  // Fail fast with a readable message instead of a stack trace.
  console.error(err.message);
  process.exit(1);
}

const { createApp } = require('./app');
const { connectDb, disconnectDb } = require('./config/db');
const { startScheduler } = require('./jobs/scheduler');

async function start() {
  await connectDb();

  const app = createApp();
  const server = app.listen(env.port, () => {
    logger.info(`CloudEvents API listening on http://localhost:${env.port}`);
  });
  server.on('error', (err) => {
    logger.error('Server could not start', { error: err.message });
    process.exit(1);
  });

  const tasks = startScheduler();

  const shutdown = async (signal) => {
    logger.info(`${signal} received, shutting down`);
    tasks.forEach((task) => task.stop());
    server.close();
    await disconnectDb();
    process.exit(0);
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

// Last line of defence: log it instead of silently crashing.
process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', { error: String(reason?.message || reason) });
});

start().catch((err) => {
  logger.error('Startup failed (is MongoDB running? try "npm run db:up")', {
    error: err.message,
  });
  process.exit(1);
});
