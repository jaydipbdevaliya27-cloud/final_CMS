import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const doctorSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      default: '',
      trim: true,
    },
    username: {
      type: String,
      default: 'dhyey',
      unique: true,
      trim: true,
      lowercase: true,
    },
    password: {
      type: String,
      required: true,
    },
    clinicName: {
      type: String,
      default: '',
      trim: true,
    },
    clinicTagline: {
      type: String,
      default: '',
      trim: true,
    },
    specialization: {
      type: String,
      default: '',
      trim: true,
    },
    degree: {
      type: String,
      default: '',
      trim: true,
    },
    regNo: {
      type: String,
      default: '',
      trim: true,
    },
    phone: {
      type: String,
      default: '',
      trim: true,
    },
    email: {
      type: String,
      default: '',
      trim: true,
    },
    address: {
      type: String,
      default: '',
      trim: true,
    },
    medicalStore: {
      type: String,
      default: '',
      trim: true,
    },
    securityQuestion: {
      type: String,
      default: '',
      trim: true,
    },
    securityAnswer: {
      type: String,
      default: '',
      trim: true,
    },
    resetToken: {
      type: String,
      default: null,
    },
    resetTokenExpiry: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

// Pre-save hook: Hash password if modified and not already hashed
doctorSchema.pre('save', async function () {
  if (this.isModified('password') && this.password) {
    if (!this.password.startsWith('$2a$') && !this.password.startsWith('$2b$')) {
      const salt = await bcrypt.genSalt(10);
      this.password = await bcrypt.hash(this.password, salt);
    }
  }
});

// Compare password using bcrypt
doctorSchema.methods.matchPassword = async function (enteredPassword) {
  if (!this.password || !enteredPassword) return false;
  return await bcrypt.compare(enteredPassword, this.password);
};

// Compare security answer (case-insensitive and trimmed)
doctorSchema.methods.matchSecurityAnswer = function (enteredAnswer) {
  if (!this.securityAnswer || !enteredAnswer) return false;
  return this.securityAnswer.trim().toLowerCase() === enteredAnswer.trim().toLowerCase();
};

const Doctor = mongoose.model('Doctor', doctorSchema);

export default Doctor;
