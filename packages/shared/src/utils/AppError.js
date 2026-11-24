/** Operational error that maps directly to an HTTP response. */
class AppError extends Error {
  /**
   * @param {number} status HTTP status code
   * @param {string} code machine-readable code, e.g. VENUE_CLASH
   * @param {string} message human-readable message (safe to show to clients)
   * @param {Array|object} [details] extra structured info (validation issues, clashing event...)
   */
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

module.exports = { AppError };
