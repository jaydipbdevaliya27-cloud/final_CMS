import mongoose from 'mongoose';

const labReportSchema = new mongoose.Schema(
  {
    reportId: {
      type: String,
      unique: true,
      index: true,
    },
    patientId: {
      type: String,
      required: true,
      index: true,
      trim: true,
    },
    patientRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Patient',
      default: null,
      index: true,
    },
    familyRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Family',
      default: null,
      index: true,
    },
    doctorRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Doctor',
      default: null,
    },
    labName: {
      type: String,
      default: 'Diagnostic Laboratory Name',
      trim: true,
    },
    entryDate: {
      type: String,
      default: () => new Date().toISOString().split('T')[0],
    },

    summary: {
      type: String,
      default: '',
      trim: true,
    },

    // Unified 37-test flat values & 5 bottom findings matching Lab Investigation Details modal
    values: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    findings: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },

    visitId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Visit',
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

const LabReport = mongoose.model('LabReport', labReportSchema);

export default LabReport;

