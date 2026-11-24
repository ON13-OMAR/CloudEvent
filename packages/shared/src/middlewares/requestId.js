const crypto = require('node:crypto');

const SAFE_ID = /^[A-Za-z0-9-]{8,64}$/;

/** Assigns x-request-id (reusing a well-formed incoming one) to req.id and the response header. */
const requestId = (req, res, next) => {
  const incoming = req.get('x-request-id');
  req.id = incoming && SAFE_ID.test(incoming) ? incoming : crypto.randomUUID();
  res.setHeader('x-request-id', req.id);
  next();
};

module.exports = { requestId };
