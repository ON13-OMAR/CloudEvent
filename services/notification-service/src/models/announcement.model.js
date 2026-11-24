const mongoose = require('mongoose');

/** Announcements sent by organizers; also the source for the "3 per event per 24 h" limit. */
const announcementSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, required: true },
    authorId: { type: String, required: true },
    subject: { type: String, required: true, trim: true, maxlength: 120 },
    body: { type: String, required: true, trim: true, maxlength: 2000 },
  },
  { timestamps: true, strict: true },
);
announcementSchema.index({ eventId: 1, createdAt: -1 });

module.exports = mongoose.models.Announcement || mongoose.model('Announcement', announcementSchema);
