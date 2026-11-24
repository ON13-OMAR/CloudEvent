const EVENT_STATUS = Object.freeze({
  DRAFT: 'draft',
  PUBLISHED: 'published',
  CANCELLED: 'cancelled',
  COMPLETED: 'completed',
});

/** Allowed status transitions. Anything not listed is rejected with 409 INVALID_TRANSITION. */
const ALLOWED_TRANSITIONS = Object.freeze({
  draft: ['published', 'cancelled'],
  published: ['cancelled', 'completed'],
  cancelled: [],
  completed: [],
});

/**
 * @param {string} from current status
 * @param {string} to requested status
 * @returns {boolean} whether the transition is allowed
 */
const canTransition = (from, to) => (ALLOWED_TRANSITIONS[from] || []).includes(to);

module.exports = { EVENT_STATUS, ALLOWED_TRANSITIONS, canTransition };
