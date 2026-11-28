const mongoose = require('mongoose');

const fileSchema = new mongoose.Schema({
  filename: { type: String, required: true },
  extractedText: { type: String, default: '' }, // V1 documents only
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },

  // V2 fields. Old V1 documents have none of these and are treated as 'legacy'.
    status: {
    type: String,
    enum: ['legacy', 'queued', 'processing', 'completed', 'failed'],
    default: 'legacy',
  },
  errorMessage: { type: String, default: null },
  storageKey: { type: String, default: null },
  totalPages: { type: Number, default: null },
  pagesDone: { type: Number, default: 0 },
  chunkCount: { type: Number, default: null },
}, { timestamps: true });

module.exports = mongoose.model('File', fileSchema);