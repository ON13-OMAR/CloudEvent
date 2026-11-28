// Sends one email, either through Amazon SES or (default in dev/test) to the log.
const { SendEmailCommand } = require('@aws-sdk/client-ses');
const aws = require('../config/aws');
const env = require('../config/env');
const logger = require('../utils/logger');

const utf8 = (data) => ({ Data: data, Charset: 'UTF-8' });

// Throws when SES rejects the message; the caller records the failure.
async function send({ to, subject, html, text }) {
  if (env.emailTransport === 'console') {
    logger.info('Email (console transport)', { to, subject, text });
    return;
  }

  await aws.ses.send(
    new SendEmailCommand({
      Source: env.emailFrom,
      Destination: { ToAddresses: [to] },
      Message: { Subject: utf8(subject), Body: { Html: utf8(html), Text: utf8(text) } },
    })
  );
}

module.exports = { send };
