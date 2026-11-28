// Which roles may do what. The backend enforces the same rules;
// here they only decide what is shown on screen.
export const ROLES = ['attendee', 'organizer', 'admin'];
export const ATTENDEES_ONLY = ['attendee'];
export const MANAGERS = ['organizer', 'admin'];
export const ADMINS = ['admin'];

export const isAdmin = (user) => user?.role === 'admin';
export const isAttendee = (user) => user?.role === 'attendee';

// May this user manage this event? (its organizer, or an admin)
export const canManage = (user, event) =>
  isAdmin(user) || (user?.role === 'organizer' && event?.organizerId === user.id);
