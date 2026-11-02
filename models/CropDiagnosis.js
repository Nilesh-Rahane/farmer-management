const mongoose = require('mongoose');

const cropDiagnosisSchema = new mongoose.Schema(
  {
    farmer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    cropName: {
      type: String,
      required: true,
      trim: true,
    },
    growthStage: {
      type: String,
      default: '',
      trim: true,
    },
    symptoms: {
      type: String,
      default: '',
      trim: true,
    },
    imageUrl: {
      type: String,
      default: '',
    },
    imageFileId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
    imageThumbnail: {
      type: String,
      default: '',
    },
    observations: {
      type: String,
      default: '',
    },
    possibleIssues: {
      type: String,
      default: '',
    },
    alternativeCauses: {
      type: String,
      default: '',
    },
    confidenceLevel: {
      type: String,
      default: 'Moderate',
    },
    recommendedSteps: {
      type: String,
      default: '',
    },
    preventiveMeasures: {
      type: String,
      default: '',
    },
    disclaimer: {
      type: String,
      default: 'AI diagnosis is a preliminary visual advisory and not a certified lab diagnosis. Please consult an agricultural extension officer or local Krishi Vigyan Kendra (KVK) before applying chemical treatments.',
    },
    language: {
      type: String,
      default: 'en',
      trim: true,
    },
    translations: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    rawAiResponse: {
      type: String,
      default: '',
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model('CropDiagnosis', cropDiagnosisSchema);
