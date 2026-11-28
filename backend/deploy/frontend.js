// Builds the React app with the API address and uploads it to the website bucket.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const { PutObjectCommand } = require('@aws-sdk/client-s3');
const { NAMES } = require('./config');
const { s3 } = require('./resources');

const FRONTEND = path.join(__dirname, '..', '..', 'frontend');

// Browsers refuse to run a script that has the wrong content type.
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

function listFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full) : [full];
  });
}

async function deployFrontend(apiUrl) {
  execSync('npm run build', {
    cwd: FRONTEND,
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'production', VITE_API_URL: apiUrl },
  });

  const dist = path.join(FRONTEND, 'dist');
  for (const file of listFiles(dist)) {
    await s3.send(
      new PutObjectCommand({
        Bucket: NAMES.webBucket,
        Key: path.relative(dist, file).split(path.sep).join('/'),
        Body: fs.readFileSync(file),
        ContentType: CONTENT_TYPES[path.extname(file)] || 'application/octet-stream',
        CacheControl: file.endsWith('index.html') ? 'no-cache' : 'public, max-age=3600',
      })
    );
  }
}

module.exports = { deployFrontend };
