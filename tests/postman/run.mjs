// Runs the Postman collection with Newman against the deployed stack.
//   npm run test:postman
// baseUrl and the demo password come from infra/.state (git-ignored) and are handed to Newman as
// in-memory environment values - never written to a file and never put on a command line.
import fs from 'node:fs';
import path from 'node:path';
import newman from 'newman';
import { API_URL, DEMO_PASSWORD, ROOT } from '../lib/index.mjs';

const dir = path.join(ROOT, 'tests', 'postman');
const environment = JSON.parse(
  fs.readFileSync(path.join(dir, 'floci.postman_environment.json'), 'utf8'),
);
const set = (key, value) => {
  const v = environment.values.find((x) => x.key === key);
  if (v) v.value = value;
  else environment.values.push({ key, value, enabled: true });
};
set('baseUrl', API_URL);
set('password', DEMO_PASSWORD);

fs.mkdirSync(path.join(dir, 'results'), { recursive: true });
newman.run(
  {
    collection: path.join(dir, 'CloudEvents.postman_collection.json'),
    environment,
    reporters: ['cli', 'junit'],
    reporter: { junit: { export: path.join(dir, 'results', 'newman-junit.xml') } },
    timeoutRequest: 120000,
    delayRequest: 100,
  },
  (err, summary) => {
    if (err) throw err;
    const s = summary.run.stats;
    const out = `Newman: ${s.requests.total} requests, ${s.assertions.total} assertions, ${s.assertions.failed} failed`;
    console.log(`\n${out}`);
    fs.writeFileSync(path.join(dir, 'results', 'summary.txt'), `${out}\n`);
    process.exit(summary.run.failures.length ? 1 : 0);
  },
);
