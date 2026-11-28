// Banner upload: kept in memory, jpeg/png/webp only, at most 2 MB.
const multer = require('multer');
const ApiError = require('../utils/ApiError');

const MAX_BYTES = 2 * 1024 * 1024;

// The first bytes of each format. The client's declared type alone cannot be trusted.
const SIGNATURES = {
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  'image/webp': (b) =>
    b.subarray(0, 4).toString('ascii') === 'RIFF' &&
    b.subarray(8, 12).toString('ascii') === 'WEBP',
};

const wrongType = () =>
  ApiError.badRequest('Only jpeg, png or webp images are allowed', [
    { field: 'banner', message: 'unsupported file type' },
  ]);

function uploadSingleImage(field) {
  const parse = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_BYTES, files: 1, fields: 5 },
    fileFilter: (req, file, cb) => {
      if (!SIGNATURES[file.mimetype]) return cb(wrongType());
      return cb(null, true);
    },
  }).single(field);

  return (req, res, next) => {
    parse(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(ApiError.payloadTooLarge('File is too large (maximum 2 MB)'));
        }
        if (err instanceof ApiError) return next(err);
        // Unexpected field names, broken multipart bodies and similar client mistakes.
        return next(ApiError.badRequest(`Upload failed: ${err.message}`));
      }
      if (!req.file) {
        return next(
          ApiError.badRequest('No file uploaded', [
            { field, message: `send the image as multipart field "${field}"` },
          ])
        );
      }
      if (!SIGNATURES[req.file.mimetype](req.file.buffer)) return next(wrongType());
      return next();
    });
  };
}

module.exports = { uploadSingleImage, MAX_BYTES };
