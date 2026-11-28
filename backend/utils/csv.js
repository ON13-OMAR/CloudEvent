// Minimal CSV builder with correct quoting and protection against CSV (formula) injection.

// Spreadsheet programs execute cells that start with these characters.
const FORMULA_START = /^[=+\-@\t\r]/;

function escapeCell(value) {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (FORMULA_START.test(text)) text = `'${text}`;
  // Quote cells containing separators, and double any quotes inside them.
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

// columns: [{ key, header }], rows: array of plain objects
function buildCsv(columns, rows) {
  const header = columns.map((c) => escapeCell(c.header)).join(',');
  const lines = rows.map((row) => columns.map((c) => escapeCell(row[c.key])).join(','));
  return `${[header, ...lines].join('\r\n')}\r\n`;
}

module.exports = { buildCsv, escapeCell };
