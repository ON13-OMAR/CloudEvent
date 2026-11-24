/** Escapes user input for safe use inside a RegExp (prevents regex injection / ReDoS patterns). */
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

module.exports = { escapeRegex };
