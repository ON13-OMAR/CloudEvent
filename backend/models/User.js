const mongoose = require('mongoose');

const ROLES = ['admin', 'organizer', 'attendee'];

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    // Never returned unless a query explicitly asks for it.
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, default: 'attendee' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true, versionKey: false }
);

// Second safety net: strip the hash from any JSON output.
userSchema.set('toJSON', {
  transform: (doc, ret) => {
    delete ret.passwordHash;
    return ret;
  },
});

const User = mongoose.model('User', userSchema);
User.ROLES = ROLES;

module.exports = User;
