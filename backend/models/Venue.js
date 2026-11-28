const mongoose = require('mongoose');

const venueSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
    address: { type: String, required: true, trim: true, minlength: 5, maxlength: 200 },
    city: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    // Null when geocoding failed.
    latitude: { type: Number, default: null, min: -90, max: 90 },
    longitude: { type: Number, default: null, min: -180, max: 180 },
    maxCapacity: { type: Number, required: true, min: 1 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, versionKey: false }
);

venueSchema.index({ city: 1 });
venueSchema.index({ name: 1, address: 1 }, { unique: true });

module.exports = mongoose.model('Venue', venueSchema);
