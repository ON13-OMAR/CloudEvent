const mongoose = require('mongoose');

/**
 * READ-ONLY views over collections owned by other services (events, venues, registrations,
 * feedbacks). Reporting needs them, and no write operation is ever issued through these models.
 * Only the fields used for filtering are typed; everything else is read as stored.
 */
const readModel = (name, collection, fields = {}) =>
  mongoose.models[name] ||
  mongoose.model(name, new mongoose.Schema(fields, { strict: false, collection }), collection);

const ObjectId = mongoose.Schema.Types.ObjectId;

const ReadEvent = readModel('ReadEvent', 'events', {
  status: String,
  organizerId: String,
  venueId: ObjectId,
  startAt: Date,
  endAt: Date,
  reminderScheduled: Boolean,
});
const ReadVenue = readModel('ReadVenue', 'venues');
const ReadRegistration = readModel('ReadRegistration', 'registrations', {
  eventId: ObjectId,
  userId: String,
  status: String,
  createdAt: Date,
});
const ReadFeedback = readModel('ReadFeedback', 'feedbacks', { eventId: ObjectId, rating: Number });

module.exports = { ReadEvent, ReadVenue, ReadRegistration, ReadFeedback };
