const mongoose = require('mongoose');

const CATEGORIES = ['academic', 'workshop', 'social', 'sports', 'career', 'other'];
const STATUSES = ['draft', 'published', 'cancelled', 'completed'];
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const eventSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, minlength: 3, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 2000, default: '' },
    category: { type: String, required: true, enum: CATEGORIES },
    date: { type: Date, required: true },
    startTime: { type: String, required: true, match: TIME_PATTERN },
    endTime: { type: String, required: true, match: TIME_PATTERN },
    venueId: { type: mongoose.Schema.Types.ObjectId, ref: 'Venue', required: true },
    city: { type: String, required: true, trim: true },
    capacity: { type: Number, required: true, min: 1 },
    // Seats taken. Only changed through atomic updates (see eventService.reserveSeat).
    confirmedCount: { type: Number, default: 0, min: 0 },
    status: { type: String, enum: STATUSES, default: 'draft' },
    organizerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    bannerKey: { type: String, default: null },
    reminderSentAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false }
);

eventSchema.index({ title: 'text', description: 'text' });
eventSchema.index({ category: 1 });
eventSchema.index({ date: 1 });
eventSchema.index({ city: 1 });
eventSchema.index({ venueId: 1, date: 1 });

const Event = mongoose.model('Event', eventSchema);
Event.CATEGORIES = CATEGORIES;
Event.STATUSES = STATUSES;
Event.TIME_PATTERN = TIME_PATTERN;

module.exports = Event;
