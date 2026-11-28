// Ticket codes such as CE-7KQ2M9XA. Look-alike characters (0/O, 1/I) are left out.
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PATTERN = /^CE-[A-Z0-9]{8}$/;

function generateTicketCode() {
  let code = '';
  for (let i = 0; i < 8; i += 1) code += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return `CE-${code}`;
}

module.exports = { generateTicketCode, PATTERN };
