// An error that already knows which HTTP status the client should receive.
class ApiError extends Error {
  constructor(status, message, errors) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
  }

  static badRequest(message, errors) {
    return new ApiError(400, message, errors);
  }

  static unauthorized(message = 'Authentication required') {
    return new ApiError(401, message);
  }

  static forbidden(message = 'You are not allowed to perform this action') {
    return new ApiError(403, message);
  }

  static notFound(message = 'Resource not found') {
    return new ApiError(404, message);
  }

  static conflict(message) {
    return new ApiError(409, message);
  }

  static payloadTooLarge(message) {
    return new ApiError(413, message);
  }

  static unprocessable(message) {
    return new ApiError(422, message);
  }

  static tooManyRequests(message) {
    return new ApiError(429, message);
  }

  static badGateway(message) {
    return new ApiError(502, message);
  }
}

module.exports = ApiError;
