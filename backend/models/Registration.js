const mongoose = require('mongoose');

const STATUSES = ['confirmed', 'waiting', 'cancelled', 'checked-in'];

const registrationSchema = new mongoose.Schema(
  {
    eventId: { type: mongoose.Schema.Types.ObjectId, ref: 'Event', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // No default: the sparse unique index only ignores documents where the field is absent.
    ticketCode: { type: String, unique: true, sparse: true },
    status: { type: String, enum: STATUSES, required: true },
    waitlistPosition: { type: Number, default: null, min: 1 },
    // When this (re-)registration was made; decides the first-in-first-out waitlist order.
    registeredAt: { type: Date, default: Date.now },
    checkedInAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
  },
  { timestamps: true, versionKey: false }
);

// One document per user per event; a re-registration reuses it.
registrationSchema.index({ eventId: 1, userId: 1 }, { unique: true });
registrationSchema.index({ eventId: 1, status: 1 });

const Registration = mongoose.model('Registration', registrationSchema);
Registration.STATUSES = STATUSES;

module.exports = Registration;
