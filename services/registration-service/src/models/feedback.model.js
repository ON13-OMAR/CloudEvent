const mongoose = require('mongoose');

const feedbackSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    userId: { type: String, required: true },
    userName: { type: String, required: true, maxlength: 80 },
    registrationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Registration', required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { timestamps: true, strict: true },
);

// One feedback per attendee per event.
feedbackSchema.index({ eventId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.models.Feedback || mongoose.model('Feedback', feedbackSchema);
