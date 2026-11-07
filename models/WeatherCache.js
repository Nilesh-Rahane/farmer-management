const mongoose = require('mongoose');

const weatherCacheSchema = new mongoose.Schema(
  {
    cacheKey: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    latitude: {
      type: Number,
      required: true,
    },
    longitude: {
      type: Number,
      required: true,
    },
    current: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    daily: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    hourly: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    source: {
      type: String,
      default: 'Open-Meteo High Resolution Weather API',
    },
    fetchedAt: {
      type: Date,
      default: Date.now,
    },
    expiresAt: {
      type: Date,
      required: true,
      index: { expires: 0 }, // MongoDB auto-deletes expired documents
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.model('WeatherCache', weatherCacheSchema);

