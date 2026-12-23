import mongoose from 'mongoose';

const certificateSchema = new mongoose.Schema(
  {
    certificateId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      index: true,
    },
    patientId: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    patientRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Patient',
      default: null,
      index: true,
    },
    doctorRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Doctor',
      default: null,
    },
    templateRef: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'CertificateTemplate',
      default: null,
    },
    templateId: {
      type: String,
      default: 'fitness',
    },
    templateName: {
      type: String,
      default: 'Medical Fitness Certificate',
    },
    medicalDiagnosis: {
      type: String,
      required: true,
      trim: true,
    },
    fromDate: {
      type: String,
      required: true,
    },
    toDate: {
      type: String,
      required: true,
    },
    joiningDate: {
      type: String,
      default: '',
    },
    restDays: {
      type: Number,
      default: 1,
    },
    showDatesSummaryBox: {
      type: Boolean,
      default: true,
    },
    bodyText: {
      type: String,
      required: true,
    },
    digitalSignature: {
      type: String,
      default: '',
    },
    issueDate: {
      type: String,
      default: () => new Date().toISOString().split('T')[0],
    },
    status: {
      type: String,
      enum: ['Issued', 'Cancelled', 'Expired'],
      default: 'Issued',
    },
  },
  {
    timestamps: true,
  }
);

const Certificate = mongoose.model('Certificate', certificateSchema);

export default Certificate;
