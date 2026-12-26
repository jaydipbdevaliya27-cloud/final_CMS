import mongoose from 'mongoose';

const syncRecordSchema = new mongoose.Schema(
  {
    clientSyncId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      trim: true,
    },
    opType: {
      type: String,
      required: true,
      trim: true,
    },
    doctorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Doctor',
      default: null,
    },
    idMapping: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    result: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
  },
  { timestamps: true }
);

// Automatically delete sync records older than 7 days
syncRecordSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 60 * 60 });

const SyncRecord = mongoose.model('SyncRecord', syncRecordSchema);

export default SyncRecord;
