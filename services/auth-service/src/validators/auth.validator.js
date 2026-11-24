const { z } = require('zod');
const { safeText } = require('@cloudevents/shared');

const email = z.string().trim().toLowerCase().email().max(254);

const registerBody = z
  .object({
    name: safeText(2, 80),
    email,
    password: z.string().min(8).max(128),
  })
  .strict();

const loginBody = z.object({ email, password: z.string().min(1).max(128) }).strict();

const refreshBody = z.object({ refreshToken: z.string().min(10).max(4096) }).strict();

module.exports = { registerBody, loginBody, refreshBody };
