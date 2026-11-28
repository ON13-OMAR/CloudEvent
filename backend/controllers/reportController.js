const reportService = require('../services/reportService');
const asyncHandler = require('../utils/asyncHandler');
const { success } = require('../utils/response');

const eventReport = asyncHandler(async (req, res) => {
  success(res, await reportService.eventReport(req.user, req.params.eventId));
});

// A file download, so this one does not use the JSON envelope.
const eventCsv = asyncHandler(async (req, res) => {
  const { filename, csv, exportKey } = await reportService.eventCsv(req.user, req.params.eventId);
  if (exportKey) res.set('X-Export-Key', exportKey);
  res.attachment(filename);
  res.type('text/csv; charset=utf-8');
  res.status(200).send(csv);
});

const adminStats = asyncHandler(async (req, res) => {
  success(res, await reportService.adminStats());
});

module.exports = { eventReport, eventCsv, adminStats };
