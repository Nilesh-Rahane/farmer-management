const mongoose = require('mongoose');

const farmLocationSchema = new mongoose.Schema(
  {
    farmer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Farmer reference is required'],
      index: true,
    },
    farmName: {
      type: String,
      trim: true,
      default: 'Main Farm',
      maxlength: [100, 'Farm name cannot exceed 100 characters'],
    },
    state: {
      type: String,
      trim: true,
      default: 'Maharashtra',
      required: [true, 'State is required'],
    },
    district: {
      type: String,
      trim: true,
      required: [true, 'District is required'],
    },
    taluka: {
      type: String,
      trim: true,
      default: '',
    },
    village: {
      type: String,
      trim: true,
      default: '',
    },
    latitude: {
      type: Number,
      required: [true, 'Latitude is required'],
      min: [-90, 'Latitude must be between -90 and 90'],
      max: [90, 'Latitude must be between -90 and 90'],
    },
    longitude: {
      type: Number,
      required: [true, 'Longitude is required'],
      min: [-180, 'Longitude must be between -180 and 180'],
      max: [180, 'Longitude must be between -180 and 180'],
    },
    elevation: {
      type: Number,
      default: null,
    },
    source: {
      type: String,
      enum: ['manual', 'device_gps', 'geocoded'],
      default: 'geocoded',
    },
    isDefault: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

farmLocationSchema.index({ farmer: 1, isDefault: -1 });

module.exports = mongoose.model('FarmLocation', farmLocationSchema);

