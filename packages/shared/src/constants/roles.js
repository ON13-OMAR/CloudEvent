/** Application roles, ordered from most to least privileged. Mirrors the Cognito groups. */
const ROLES = Object.freeze({ ADMIN: 'admin', ORGANIZER: 'organizer', ATTENDEE: 'attendee' });
const ROLE_PRECEDENCE = [ROLES.ADMIN, ROLES.ORGANIZER, ROLES.ATTENDEE];

module.exports = { ROLES, ROLE_PRECEDENCE };
