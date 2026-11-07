const mongoose = require('mongoose');

const weatherPreferenceSchema = new mongoose.Schema(
  {
    farmer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Farmer reference is required'],
      unique: true,
      index: true,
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
    rainAlert: {
      type: Boolean,
      default: true,
    },
    rainProbThreshold: {
      type: Number,
      default: 60, // percentage 0-100
      min: 10,
      max: 100,
    },
    rainThresholdMm: {
      type: Number,
      default: 15, // mm in 24 hours
      min: 1,
      max: 200,
    },
    windAlert: {
      type: Boolean,
      default: true,
    },
    windThresholdKmh: {
      type: Number,
      default: 35, // km/h
      min: 15,
      max: 120,
    },
    tempHighAlert: {
      type: Boolean,
      default: true,
    },
    tempHighThresholdC: {
      type: Number,
      default: 38, // °C
      min: 25,
      max: 55,
    },
    tempLowAlert: {
      type: Boolean,
      default: true,
    },
    tempLowThresholdC: {
      type: Number,
      default: 12, // °C
      min: 0,
      max: 25,
    },
    severeWeatherAlert: {
      type: Boolean,
      default: true,
    },
    browserNotifications: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('WeatherPreference', weatherPreferenceSchema);

