const { SendEmailCommand } = require('@aws-sdk/client-ses');
const { sesClient, getEnv } = require('@cloudevents/shared');

/**
 * Sends one e-mail through SES (captured, not delivered, on Floci: GET /_aws/ses).
 * @param {{to: string, subject: string, text: string, html: string}} mail
 * @returns {Promise<string>} the SES message id
 */
const sendEmail = async ({ to, subject, text, html }) => {
  const res = await sesClient().send(
    new SendEmailCommand({
      Source: getEnv().SENDER_EMAIL,
      Destination: { ToAddresses: [to] },
      Message: {
        Subject: { Data: subject, Charset: 'UTF-8' },
        Body: { Text: { Data: text, Charset: 'UTF-8' }, Html: { Data: html, Charset: 'UTF-8' } },
      },
    }),
  );
  return res.MessageId;
};

module.exports = { sendEmail };
