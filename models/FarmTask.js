const mongoose = require('mongoose');

const farmTaskSchema = new mongoose.Schema(
  {
    farmer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    title: {
      type: String,
      required: [true, 'Task title is required'],
      trim: true,
      maxlength: 200,
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: 1000,
    },
    taskType: {
      type: String,
      enum: ['task', 'reminder'],
      default: 'task',
    },
    cropName: {
      type: String,
      trim: true,
      default: '',
      maxlength: 100,
    },
    dueDate: {
      type: Date,
      default: null,
      index: true,
    },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high'],
      default: 'medium',
    },
    status: {
      type: String,
      enum: ['pending', 'completed', 'cancelled'],
      default: 'pending',
      index: true,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    clientTxId: {
      type: String,
      trim: true,
      maxlength: 120,
    },
  },
  {
    timestamps: true,
  }
);

farmTaskSchema.index({ farmer: 1, status: 1, dueDate: 1 });
farmTaskSchema.index(
  { farmer: 1, clientTxId: 1 },
  { unique: true, partialFilterExpression: { clientTxId: { $type: 'string' } } }
);

module.exports = mongoose.model('FarmTask', farmTaskSchema);
