const mongoose = require('mongoose');

const thresholdSubSchema = new mongoose.Schema(
  {
    rainAlert: { type: Boolean, default: true },
    rainProbThreshold: { type: Number, default: 60, min: 10, max: 100 },
    rainThresholdMm: { type: Number, default: 15, min: 1, max: 200 },
    windAlert: { type: Boolean, default: true },
    windThresholdKmh: { type: Number, default: 35, min: 10, max: 120 },
    tempHighAlert: { type: Boolean, default: true },
    tempHighThresholdC: { type: Number, default: 38, min: 25, max: 55 },
    tempLowAlert: { type: Boolean, default: true },
    tempLowThresholdC: { type: Number, default: 12, min: 0, max: 25 },
    severeWeatherAlert: { type: Boolean, default: true },
    hailAlert: { type: Boolean, default: true },
  },
  { _id: false }
);

const weatherPreferenceSchema = new mongoose.Schema(
  {
    farmer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Farmer reference is required'],
      unique: true,
      index: true,
    },
    // Alert Location Mode: 'farm' (My Farm only), 'current' (Current GPS only), 'both' (Both Locations)
    alertLocationMode: {
      type: String,
      enum: ['farm', 'current', 'both'],
      default: 'farm',
    },
    preferredLocation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FarmLocation',
      default: null,
    },
    preferredLanguage: {
      type: String,
      enum: ['mr', 'en'],
      default: 'mr',
    },
    // Last saved Current Device Location GPS
    currentLocation: {
      latitude: { type: Number, default: null },
      longitude: { type: Number, default: null },
      name: { type: String, default: '' },
      updatedAt: { type: Date, default: null },
    },
    // Preset modes: 'normal', 'sensitive', 'custom'
    farmPreset: {
      type: String,
      enum: ['normal', 'sensitive', 'custom'],
      default: 'normal',
    },
    currentPreset: {
      type: String,
      enum: ['normal', 'sensitive', 'custom'],
      default: 'normal',
    },
    // Independent thresholds for Farm Location
    farmThresholds: {
      type: thresholdSubSchema,
      default: () => ({}),
    },
    // Independent thresholds for Current Device Location
    currentThresholds: {
      type: thresholdSubSchema,
      default: () => ({}),
    },
    // Notification Channels
    browserNotifications: {
      type: Boolean,
      default: true,
    },
    emailNotifications: {
      type: Boolean,
      default: true,
    },
    smsNotifications: {
      type: Boolean,
      default: true,
    },
    // Monitoring timestamps
    lastWeatherCheck: {
      type: Date,
      default: null,
    },
    lastFarmWeatherCheck: {
      type: Date,
      default: null,
    },
    lastCurrentWeatherCheck: {
      type: Date,
      default: null,
    },
    // Legacy top-level compatibility fields
    rainAlert: { type: Boolean, default: true },
    rainProbThreshold: { type: Number, default: 60 },
    rainThresholdMm: { type: Number, default: 15 },
    windAlert: { type: Boolean, default: true },
    windThresholdKmh: { type: Number, default: 35 },
    tempHighAlert: { type: Boolean, default: true },
    tempHighThresholdC: { type: Number, default: 38 },
    tempLowAlert: { type: Boolean, default: true },
    tempLowThresholdC: { type: Number, default: 12 },
    severeWeatherAlert: { type: Boolean, default: true },
  },
  {
    timestamps: true,
  }
);

// Pre-save hook: keep legacy top-level fields synchronized with farmThresholds
weatherPreferenceSchema.pre('save', function () {
  if (this.farmThresholds) {
    this.rainAlert = this.farmThresholds.rainAlert;
    this.rainProbThreshold = this.farmThresholds.rainProbThreshold;
    this.rainThresholdMm = this.farmThresholds.rainThresholdMm;
    this.windAlert = this.farmThresholds.windAlert;
    this.windThresholdKmh = this.farmThresholds.windThresholdKmh;
    this.tempHighAlert = this.farmThresholds.tempHighAlert;
    this.tempHighThresholdC = this.farmThresholds.tempHighThresholdC;
    this.tempLowAlert = this.farmThresholds.tempLowAlert;
    this.tempLowThresholdC = this.farmThresholds.tempLowThresholdC;
    this.severeWeatherAlert = this.farmThresholds.severeWeatherAlert;
  }
});

module.exports = mongoose.model('WeatherPreference', weatherPreferenceSchema);
