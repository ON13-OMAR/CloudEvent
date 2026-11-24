const mongoose = require('mongoose');
const { EVENT_STATUS } = require('@cloudevents/shared');

const CATEGORIES = [
  'conference',
  'workshop',
  'seminar',
  'meetup',
  'concert',
  'sports',
  'networking',
  'other',
];

const eventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 2000, default: '' },
    category: { type: String, enum: CATEGORIES, required: true },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    venueId: { type: mongoose.Schema.Types.ObjectId, ref: 'Venue', required: true },
    /** Cognito `sub` of the organizer (references users.cognitoSub). */
    organizerId: { type: String, required: true, index: true },
    capacity: { type: Number, required: true, min: 1, max: 100000 },
    seatsTaken: {
      type: Number,
      default: 0,
      min: 0,
      validate: {
        validator(v) {
          return v <= this.capacity;
        },
        message: 'seatsTaken cannot exceed capacity',
      },
    },
    status: { type: String, enum: Object.values(EVENT_STATUS), default: EVENT_STATUS.DRAFT },
    bannerKey: { type: String },
    weatherCache: {
      data: { type: mongoose.Schema.Types.Mixed },
      fetchedAt: { type: Date },
    },
    reminderScheduled: { type: Boolean, default: false },
  },
  { timestamps: true, strict: true },
);

eventSchema.index({ title: 'text', description: 'text' });
eventSchema.index({ venueId: 1, startAt: 1, endAt: 1 });
eventSchema.index({ status: 1, startAt: 1 });
eventSchema.index({ category: 1 });

const Event = mongoose.models.Event || mongoose.model('Event', eventSchema);

module.exports = Event;
module.exports.CATEGORIES = CATEGORIES;
