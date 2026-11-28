// JSON-line logger: one JSON object per line, which CloudWatch Logs can search by field.
const { AsyncLocalStorage } = require('async_hooks');

// Remembers the current request id so every log line inside a request carries it.
const requestContext = new AsyncLocalStorage();

function write(level, message, meta = {}) {
  // Keep test output readable.
  if (process.env.NODE_ENV === 'test') return;
  const line = JSON.stringify({
    level,
    message,
    requestId: requestContext.getStore() || null,
    timestamp: new Date().toISOString(),
    ...meta,
  });
  const stream = level === 'error' ? process.stderr : process.stdout;
  stream.write(`${line}\n`);
}

// Some network errors (e.g. connection refused) arrive with an empty message.
const errorText = (err) => err?.message || err?.code || err?.name || 'unknown error';

module.exports = {
  requestContext,
  errorText,
  info: (message, meta) => write('info', message, meta),
  warn: (message, meta) => write('warn', message, meta),
  error: (message, meta) => write('error', message, meta),
};
