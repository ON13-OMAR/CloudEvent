/**
 * Escapes one CSV cell. Cells starting with = + - @ TAB or CR are prefixed with a single quote so
 * spreadsheet software never evaluates them as formulas (CSV injection), then RFC 4180 quoting is applied.
 * @param {unknown} value
 * @returns {string}
 */
const escapeCell = (value) => {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/**
 * @param {Array<object>} rows
 * @param {Array<{key: string, header: string}>} columns
 * @returns {string} CSV text with CRLF line endings
 */
const toCsv = (rows, columns) => {
  const lines = [columns.map((c) => escapeCell(c.header)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => escapeCell(row[c.key])).join(','));
  return `${lines.join('\r\n')}\r\n`;
};

module.exports = { escapeCell, toCsv };
