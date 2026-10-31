const mongoose = require('mongoose');

const workerConnectionSchema = new mongoose.Schema(
  {
    farmer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Farmer ID is required'],
      index: true,
    },
    worker: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Worker ID is required'],
      index: true,
    },
    status: {
      type: String,
      enum: {
        values: ['pending', 'approved', 'rejected', 'revoked', 'settled', 'inactive'],
        message: '{VALUE} is not a valid connection status',
      },
      default: 'approved',
      index: true,
    },
    initiatedBy: {
      type: String,
      enum: ['farmer', 'worker'],
      default: 'farmer',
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
    notes: {
      type: String,
      trim: true,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

// Prevent duplicate connections between the same farmer and worker
workerConnectionSchema.index({ farmer: 1, worker: 1 }, { unique: true });
workerConnectionSchema.index({ worker: 1, status: 1 });
workerConnectionSchema.index({ farmer: 1, status: 1 });

module.exports = mongoose.model('WorkerConnection', workerConnectionSchema);
