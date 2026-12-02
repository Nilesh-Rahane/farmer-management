const mongoose = require('mongoose');

const RETENTION_DAYS = 30;

const assistantMessageSchema = new mongoose.Schema(
  {
    role: {
      type: String,
      enum: ['user', 'assistant'],
      required: true,
    },
    text: {
      type: String,
      required: true,
      maxlength: 6000,
    },
    speechText: {
      type: String,
      default: '',
      maxlength: 2000,
    },
    inputMode: {
      type: String,
      enum: ['text', 'voice'],
      default: 'text',
    },
    lang: {
      type: String,
      enum: ['mr', 'en'],
      default: 'mr',
    },
    kind: {
      type: String,
      enum: [
        'answer',
        'action_draft',
        'daily_summary',
        'clarification',
        'multi_step_report',
        'delete_confirm',
        'update_confirm',
        'multi_action_draft',
        'task_draft',
        'duplicate_check',
        'analysis',
        'unsupported',
        'error',
      ],
      default: 'answer',
    },
    intent: {
      type: String,
      default: 'unknown',
    },
    contextMeta: {
      topic: { type: String, default: null },
      period: { type: String, default: null },
      cropName: { type: String, default: null },
      category: { type: String, default: null },
      workerName: { type: String, default: null },
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  { _id: false }
);

const assistantConversationSchema = new mongoose.Schema(
  {
    farmer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
    title: {
      type: String,
      default: 'शेतकरी संवाद',
      maxlength: 120,
    },
    messages: {
      type: [assistantMessageSchema],
      default: [],
    },
    lastContext: {
      topic: { type: String, default: null },
      period: { type: String, default: null },
      cropName: { type: String, default: null },
      category: { type: String, default: null },
      workerName: { type: String, default: null },
    },
    pendingAction: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + RETENTION_DAYS * 24 * 60 * 60 * 1000),
    },
  },
  { timestamps: true }
);

assistantConversationSchema.index({ farmer: 1, isActive: 1, updatedAt: -1 });
// Automatic privacy retention cleanup (deletes old transcripts after 30 days)
assistantConversationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('AssistantConversation', assistantConversationSchema);
