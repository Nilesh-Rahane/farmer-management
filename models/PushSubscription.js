const mongoose = require('mongoose');

const pushSubscriptionSchema = new mongoose.Schema(
  {
    farmer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Farmer reference is required'],
      index: true,
    },
    endpoint: {
      type: String,
      required: [true, 'Push endpoint is required'],
      unique: true,
      trim: true,
    },
    keys: {
      p256dh: {
        type: String,
        required: [true, 'p256dh public key is required'],
        trim: true,
      },
      auth: {
        type: String,
        required: [true, 'auth authentication secret is required'],
        trim: true,
      },
    },
    userAgent: {
      type: String,
      trim: true,
      default: '',
    },
    deviceType: {
      type: String,
      enum: ['mobile', 'tablet', 'desktop', 'unknown'],
      default: 'unknown',
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    lastDeliveredAt: {
      type: Date,
      default: null,
    },
    failureCount: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

pushSubscriptionSchema.index({ farmer: 1, isActive: 1 });

module.exports = mongoose.model('PushSubscription', pushSubscriptionSchema);

