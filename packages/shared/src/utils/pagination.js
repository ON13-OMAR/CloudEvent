const { z } = require('zod');

/** zod schema fragment for ?page&pageSize (pageSize capped at 50). */
const paginationQuery = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
};

/**
 * @param {{page?: number, pageSize?: number}} query already-validated query
 * @returns {{page: number, pageSize: number, skip: number, limit: number}}
 */
const getPagination = ({ page = 1, pageSize = 20 } = {}) => ({
  page,
  pageSize,
  skip: (page - 1) * pageSize,
  limit: pageSize,
});

/** Standard list envelope. */
const paginated = (items, total, { page, pageSize }) => ({ items, page, pageSize, total });

module.exports = { paginationQuery, getPagination, paginated };
