const mongoose = require('mongoose');
const { ROLES } = require('../constants/roles');

/** Mirror of the Cognito user; Cognito remains the source of truth for credentials and groups. */
const userSchema = new mongoose.Schema(
  {
    cognitoSub: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    role: { type: String, enum: Object.values(ROLES), default: ROLES.ATTENDEE, index: true },
    status: { type: String, enum: ['active', 'disabled'], default: 'active', index: true },
  },
  { timestamps: true, strict: true },
);

module.exports = mongoose.models.User || mongoose.model('User', userSchema);
