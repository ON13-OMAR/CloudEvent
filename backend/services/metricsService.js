// Optional CloudWatch custom metrics. Off by default; a failure never affects the request.
const { PutMetricDataCommand } = require('@aws-sdk/client-cloudwatch');
const aws = require('../config/aws');
const env = require('../config/env');
const logger = require('../utils/logger');

const NAMESPACE = 'CloudEvents';

async function record(metricName, value = 1) {
  if (!env.enableCloudwatchMetrics) return;
  try {
    await aws.cloudwatch.send(
      new PutMetricDataCommand({
        Namespace: NAMESPACE,
        MetricData: [{ MetricName: metricName, Value: value, Unit: 'Count' }],
      })
    );
  } catch (err) {
    logger.warn('CloudWatch metric was not recorded', {
      metricName,
      error: logger.errorText(err),
    });
  }
}

module.exports = { record };
