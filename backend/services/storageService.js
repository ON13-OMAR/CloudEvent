// S3: event banners (Event component) and CSV report copies (Notification & Reporting).
const crypto = require('crypto');
const { PutObjectCommand } = require('@aws-sdk/client-s3');
const aws = require('../config/aws');
const env = require('../config/env');
const logger = require('../utils/logger');
const ApiError = require('../utils/ApiError');

const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function put(bucket, key, body, contentType) {
  return aws.s3.send(
    new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType })
  );
}

// Plain object URL. The banners bucket must allow public reads for it to load in a browser.
function getUrl(bucket, key) {
  const { region } = env.aws;
  // Inside Docker the code reaches the emulator by a name that the browser cannot use.
  const endpointUrl = env.aws.publicEndpointUrl || env.aws.endpointUrl;
  const path = key.split('/').map(encodeURIComponent).join('/');
  if (endpointUrl) return `${endpointUrl.replace(/\/$/, '')}/${bucket}/${path}`;
  return `https://${bucket}.s3.${region}.amazonaws.com/${path}`;
}

const getBannerUrl = (key) => (key ? getUrl(env.s3.bannersBucket, key) : null);

// Uploads a banner and returns its key. The file name is generated, never taken from the client.
async function uploadBanner(eventId, file) {
  const random = crypto.randomBytes(6).toString('hex');
  const key = `banners/${eventId}/${Date.now()}-${random}.${EXTENSIONS[file.mimetype]}`;
  try {
    await put(env.s3.bannersBucket, key, file.buffer, file.mimetype);
  } catch (err) {
    logger.error('Banner upload to S3 failed', { eventId, error: logger.errorText(err) });
    throw ApiError.badGateway('File storage is unavailable');
  }
  return key;
}

// Best effort: returns the key, or null when S3 could not be reached.
async function putExport(eventId, csv) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const key = `exports/${eventId}/${stamp}.csv`;
  try {
    await put(env.s3.exportsBucket, key, csv, 'text/csv; charset=utf-8');
    return key;
  } catch (err) {
    logger.warn('CSV export was not stored in S3', { eventId, error: logger.errorText(err) });
    return null;
  }
}

module.exports = { uploadBanner, putExport, getUrl, getBannerUrl };
