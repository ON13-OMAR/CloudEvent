const mongoose = require('mongoose');

const TYPES = [
  'confirmation',
  'waitlist',
  'promoted',
  'cancellation',
  'event_updated',
  'event_cancelled',
  'reminder',
  'announcement',
];
const STATUSES = ['sent', 'failed'];

// A log entry for every email the system tried to send.
const notificationSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: TYPES, required: true },
    subject: { type: String, required: true, trim: true, maxlength: 250 },
    status: { type: String, enum: STATUSES, required: true },
    error: { type: String, maxlength: 500, default: null },
    sentAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false }
);

notificationSchema.index({ eventId: 1 });

const Notification = mongoose.model('Notification', notificationSchema);
Notification.TYPES = TYPES;
Notification.STATUSES = STATUSES;

module.exports = Notification;
