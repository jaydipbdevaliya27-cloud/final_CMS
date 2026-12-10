import mongoose from 'mongoose';

const patientSchema = new mongoose.Schema(
  {
    patientId: {
      type: String,
      unique: true,
      index: true,
    },
    familyId: {
      type: String,
      required: false,
      default: '',
      index: true,
    },
    familyRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Family',
      default: null,
      index: true,
    },
    name: {
      type: String,
      required: [true, 'Patient name is required'],
      trim: true,
    },
    age: {
      type: String, // Accepts e.g. "35", "6M", "2Y"
      trim: true,
      default: '',
    },
    dob: {
      type: String,
      trim: true,
      default: '',
    },
    ageRecordedAt: {
      type: Date,
      default: null,
    },
    houseNo: {
      type: String,
      trim: true,
      default: '',
    },
    gender: {
      type: String,
      default: 'Not Specified',
    },
    bloodGroup: {
      type: String,
      trim: true,
      default: '',
    },
    allergies: {
      type: [String],
      default: [],
    },
    area: {
      type: String,
      trim: true,
      default: '',
    },
    phone: {
      type: String,
      trim: true,
      default: '',
    },
    relation: {
      type: String,
      default: 'Self',
      trim: true,
    },
    isHead: {
      type: Boolean,
      default: false,
    },
    registrationDoneBy: {
      type: String,
      default: 'Family Member',
    },
    totalDue: {
      type: Number,
      default: 0,
    },
    deposit: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
  }
);

// Search & performance indexes
patientSchema.index({ name: 1 });
patientSchema.index({ phone: 1 });
patientSchema.index({ createdAt: -1 });

const Patient = mongoose.model('Patient', patientSchema);

export default Patient;
