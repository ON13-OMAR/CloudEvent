const mongoose = require('mongoose');

const venueSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    address: { type: String, required: true, trim: true, maxlength: 300 },
    city: { type: String, required: true, trim: true, maxlength: 80 },
    location: {
      lat: { type: Number, required: true, min: -90, max: 90 },
      lng: { type: Number, required: true, min: -180, max: 180 },
    },
    maxCapacity: { type: Number, required: true, min: 1, max: 100000 },
    isOutdoor: { type: Boolean, default: false },
    /** Cognito `sub` of the creator (references users.cognitoSub). */
    createdBy: { type: String, required: true, index: true },
  },
  { timestamps: true, strict: true },
);

venueSchema.index({ city: 1 });
venueSchema.index({ name: 'text', address: 'text' });

module.exports = mongoose.models.Venue || mongoose.model('Venue', venueSchema);
