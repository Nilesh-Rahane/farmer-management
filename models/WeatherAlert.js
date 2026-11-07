const mongoose = require('mongoose');

const weatherAlertSchema = new mongoose.Schema(
  {
    farmer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Farmer reference is required'],
      index: true,
    },
    farmLocation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FarmLocation',
      default: null,
    },
    alertKey: {
      type: String,
      required: true,
      index: true,
    },
    alertType: {
      type: String,
      enum: ['rain', 'heavy_rain', 'strong_wind', 'high_temp', 'cold_wave', 'severe', 'crop_advisory'],
      required: true,
    },
    severity: {
      type: String,
      enum: ['informational', 'warning', 'severe'],
      default: 'warning',
    },
    titleEn: {
      type: String,
      required: true,
      trim: true,
    },
    titleMr: {
      type: String,
      required: true,
      trim: true,
    },
    messageEn: {
      type: String,
      required: true,
      trim: true,
    },
    messageMr: {
      type: String,
      required: true,
      trim: true,
    },
    precautionEn: {
      type: String,
      trim: true,
      default: '',
    },
    precautionMr: {
      type: String,
      trim: true,
      default: '',
    },
    measurements: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    source: {
      type: String,
      default: 'Open-Meteo High Resolution Forecast & AgroMet Rules',
    },
    expectedPeriodEn: {
      type: String,
      default: 'Next 24 Hours',
    },
    expectedPeriodMr: {
      type: String,
      default: 'पुढील २४ तास',
    },
    startTime: {
      type: Date,
      default: Date.now,
    },
    expiryTime: {
      type: Date,
      required: true,
      index: true,
    },
    isRead: {
      type: Boolean,
      default: false,
    },
    readAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

weatherAlertSchema.index({ farmer: 1, createdAt: -1 });
weatherAlertSchema.index({ farmer: 1, isRead: 1 });
weatherAlertSchema.index({ farmer: 1, alertKey: 1 });

module.exports = mongoose.model('WeatherAlert', weatherAlertSchema);

