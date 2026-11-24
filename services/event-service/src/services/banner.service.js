const crypto = require('node:crypto');
const { GetObjectCommand, HeadObjectCommand, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { createPresignedPost } = require('@aws-sdk/s3-presigned-post');
const { s3Client, s3PresignClient, getEnv, AppError, logger } = require('@cloudevents/shared');
const { ALLOWED_BANNER_TYPES, MAX_BANNER_BYTES } = require('../validators/event.validator');

const UPLOAD_TTL_SECONDS = 300;

const keyPrefix = (eventId) => `banners/${eventId}/`;

/**
 * Presigned POST for a direct browser -> S3 upload. The policy pins the content type, a 1 B..2 MB
 * size range and an object key under banners/<eventId>/, so the client cannot upload anything else.
 *
 * @param {{_id: unknown}} event
 * @param {string} contentType one of image/jpeg|png|webp (validated upstream)
 */
const createUploadUrl = async (event, contentType) => {
  const key = `${keyPrefix(event._id)}${crypto.randomUUID()}`;
  const { url, fields } = await createPresignedPost(s3PresignClient(), {
    Bucket: getEnv().BANNER_BUCKET,
    Key: key,
    Expires: UPLOAD_TTL_SECONDS,
    Fields: { 'Content-Type': contentType },
    Conditions: [
      ['content-length-range', 1, MAX_BANNER_BYTES],
      ['eq', '$Content-Type', contentType],
    ],
  });
  return { url, fields, key, expiresIn: UPLOAD_TTL_SECONDS, maxBytes: MAX_BANNER_BYTES };
};

/**
 * Confirms an uploaded banner: the key must live under this event's prefix, the object must exist
 * and still satisfy type/size limits (defence in depth - S3 enforced them at upload time too).
 *
 * @returns {Promise<string>} the confirmed key
 */
const confirmBanner = async (event, key) => {
  if (!key.startsWith(keyPrefix(event._id)) || key.includes('..')) {
    throw new AppError(400, 'INVALID_BANNER_KEY', 'Banner key does not belong to this event');
  }
  const bucket = getEnv().BANNER_BUCKET;
  let head;
  try {
    head = await s3Client().send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
  } catch (err) {
    if (err.name === 'NotFound' || err.$metadata?.httpStatusCode === 404) {
      throw new AppError(400, 'BANNER_NOT_FOUND', 'No uploaded banner found for this key');
    }
    throw err;
  }
  const remove = () =>
    s3Client()
      .send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
      .catch((e) => logger.error({ err: e.message }, 'failed to delete rejected banner'));

  if (!ALLOWED_BANNER_TYPES.includes(head.ContentType)) {
    await remove();
    throw new AppError(400, 'INVALID_BANNER_TYPE', 'Banner must be a JPEG, PNG or WebP image');
  }
  if (head.ContentLength > MAX_BANNER_BYTES) {
    await remove();
    throw new AppError(413, 'BANNER_TOO_LARGE', 'Banner must be 2 MB or smaller');
  }
  return key;
};

/** Short-lived presigned GET URL for a private banner object. */
const presignBannerUrl = (key) =>
  getSignedUrl(
    s3PresignClient(),
    new GetObjectCommand({ Bucket: getEnv().BANNER_BUCKET, Key: key }),
    {
      expiresIn: UPLOAD_TTL_SECONDS,
    },
  );

module.exports = { createUploadUrl, confirmBanner, presignBannerUrl, keyPrefix };
