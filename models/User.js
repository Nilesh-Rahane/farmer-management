const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Please provide a name'],
      trim: true,
      maxlength: [100, 'Name cannot exceed 100 characters'],
    },
    email: {
      type: String,
      required: [true, 'Please provide an email address'],
      unique: true,
      trim: true,
      lowercase: true,
      match: [
        /^\w+([.-]?\w+)*@\w+([.-]?\w+)*(\.\w{2,3})+$/,
        'Please provide a valid email address',
      ],
    },
    password: {
      type: String,
      required: [
        function () {
          return !this.googleId;
        },
        'Please provide a password',
      ],
      minlength: [6, 'Password must be at least 6 characters long'],
      select: false, // Don't return password by default
    },
    googleId: {
      type: String,
      sparse: true,
      index: true,
    },
    avatar: {
      type: String,
      default: '',
    },
    avatarFileId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    avatarPosition: {
      type: String,
      enum: ['center', 'center 20%', 'center 75%', 'top', 'bottom'],
      default: 'center',
    },
    authProvider: {
      type: String,
      enum: ['local', 'google'],
      default: 'local',
    },
    role: {
      type: String,
      enum: {
        values: ['farmer', 'worker'],
        message: '{VALUE} is not a valid role',
      },
      default: 'farmer',
    },
    roles: {
      type: [String],
      enum: {
        values: ['farmer', 'worker'],
        message: '{VALUE} is not a valid role',
      },
      default: undefined,
    },
    phone: {
      type: String,
      trim: true,
      default: '',
    },
    // Farmer-specific metadata
    farmName: {
      type: String,
      trim: true,
      default: '',
    },
    farmLocation: {
      type: String,
      trim: true,
      default: '',
    },
    farmSizeAcres: {
      type: Number,
      default: 0,
    },
    // Worker-specific fields
    farmerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    dailyWageRate: {
      type: Number,
      default: 500,
      min: [0, 'Daily wage rate cannot be negative'],
    },
    specialization: {
      type: String,
      trim: true,
      default: 'General Labor',
    },
    status: {
      type: String,
      enum: {
        values: ['active', 'inactive', 'settled'],
        message: '{VALUE} is not a valid worker status',
      },
      default: 'active',
    },
    isArchived: {
      type: Boolean,
      default: false,
      index: true,
    },
    archivedAt: {
      type: Date,
      default: null,
    },
    archiveReason: {
      type: String,
      trim: true,
      default: '',
    },
    welcomeEmailSent: {
      type: Boolean,
      default: false,
      index: true,
    },
    welcomeEmailSentAt: {
      type: Date,
      default: null,
    },
    welcomeEmailError: {
      type: String,
      default: null,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
    passwordChangedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

userSchema.index({ farmerId: 1, role: 1, isArchived: 1 });

// Hash password before saving if modified, and revoke older tokens on password change
userSchema.pre('save', async function () {
  if (!this.isModified('password') || !this.password) {
    return;
  }
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  if (!this.isNew) {
    this.passwordChangedAt = new Date();
    this.tokenVersion = (this.tokenVersion || 0) + 1;
  }
});

// Compare password method
userSchema.methods.matchPassword = async function (enteredPassword) {
  if (!this.password) {
    return false;
  }
  return await bcrypt.compare(enteredPassword, this.password);
};

// Return normalized effective roles for single-role or dual-role accounts
userSchema.methods.getEffectiveRoles = function () {
  if (Array.isArray(this.roles) && this.roles.length > 0) {
    const valid = [...new Set(this.roles.filter((r) => r === 'farmer' || r === 'worker'))];
    if (valid.length > 0) return valid;
  }
  if (this.role === 'farmer' || this.role === 'worker') {
    return [this.role];
  }
  return [];
};

// Remove sensitive fields when converting to JSON
userSchema.methods.toJSON = function () {
  const obj = this.toObject();
  delete obj.password;
  delete obj.avatarFileId;
  delete obj.__v;
  return obj;
};

module.exports = mongoose.model('User', userSchema);
