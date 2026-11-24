const mongoose = require('mongoose');

const STATUSES = ['confirmed', 'waitlisted', 'cancelled', 'checked_in'];
/** Statuses that occupy a place (a person may hold at most one of these per event). */
const ACTIVE_STATUSES = ['confirmed', 'waitlisted', 'checked_in'];

const registrationSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    /** Cognito `sub` of the attendee (references users.cognitoSub). */
    userId: { type: String, required: true },
    // Snapshots taken at registration time so lists, e-mails and reports need no cross-service call.
    userName: { type: String, required: true, maxlength: 80 },
    userEmail: { type: String, required: true, lowercase: true, maxlength: 254 },
    eventTitle: { type: String, required: true },
    eventStartAt: { type: Date, required: true },
    eventEndAt: { type: Date, required: true },
    ticketCode: { type: String },
    status: { type: String, enum: STATUSES, required: true },
    waitlistPosition: { type: Number, min: 1 },
    checkedInAt: { type: Date },
    cancelledAt: { type: Date },
    promotedAt: { type: Date },
  },
  { timestamps: true, strict: true },
);

// One active registration per person per event (cancelled ones do not count).
registrationSchema.index(
  { eventId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { status: { $in: ACTIVE_STATUSES } } },
);
registrationSchema.index({ eventId: 1, status: 1, createdAt: 1 });
registrationSchema.index({ userId: 1, status: 1, eventStartAt: 1 });
registrationSchema.index(
  { ticketCode: 1 },
  { unique: true, partialFilterExpression: { ticketCode: { $type: 'string' } } },
);

const Registration =
  mongoose.models.Registration || mongoose.model('Registration', registrationSchema);

module.exports = Registration;
module.exports.STATUSES = STATUSES;
module.exports.ACTIVE_STATUSES = ACTIVE_STATUSES;
