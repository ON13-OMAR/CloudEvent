// "npm run deploy": puts the whole application on Floci. Safe to run again after a change.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const resources = require('./resources');
const { deployFunctions } = require('./lambdas');
const { deployApi } = require('./api');
const { deployFrontend } = require('./frontend');

async function main() {
  await fetch(config.ENDPOINT).catch(() => {
    throw new Error('Floci is not running. Start Docker, then "npm run aws:up"');
  });

  console.log('S3 buckets, SQS queues and SES sender');
  await resources.createStorage();
  await resources.createQueues();
  await resources.verifySender();

  console.log('IAM roles and Lambda functions');
  await deployFunctions();

  console.log('API Gateway');
  const apiUrl = await deployApi();

  console.log('Frontend');
  await deployFrontend(apiUrl);

  // Used by the smoke test.
  fs.writeFileSync(
    path.join(__dirname, 'outputs.json'),
    `${JSON.stringify({ apiUrl, websiteUrl: config.WEBSITE_URL }, null, 2)}\n`
  );
  console.log(`\nDeployed.\n  Website: ${config.WEBSITE_URL}\n  API:     ${apiUrl}/api`);
}

main().catch((err) => {
  console.error(`Deployment failed: ${err.name}: ${err.message}`);
  process.exit(1);
});
