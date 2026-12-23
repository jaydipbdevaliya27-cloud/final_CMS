import Certificate from '../models/Certificate.js';
import CertificateTemplate from '../models/CertificateTemplate.js';
import Counter from '../models/Counter.js';
import Patient from '../models/Patient.js';
import Doctor from '../models/Doctor.js';

// Predefined default medical templates
const DEFAULT_TEMPLATES = [
  {
    templateKey: 'fitness',
    name: 'Medical Fitness Certificate',
    category: 'Fitness',
    defaultBodyText:
      'This is to certify that {PATIENT_NAME}, aged {AGE}, has been under medical care for {DIAGNOSIS} and was advised leave of absence from {FROM_DATE} to {TO_DATE} ({REST_DAYS} days). The patient is now clinically examined, found fully recovered, and declared medically fit to resume and join duties on {JOINING_DATE}.',
  },
  {
    templateKey: 'leave_rest',
    name: 'Medical Leave & Rest Certificate',
    category: 'Leave',
    defaultBodyText:
      'This is to certify that {PATIENT_NAME}, aged {AGE}, is under my medical treatment for {DIAGNOSIS}. The patient is advised complete physical rest and leave of absence from {FROM_DATE} to {TO_DATE} ({REST_DAYS} days) for proper recovery and is advised to join duties on {JOINING_DATE}.',
  },
  {
    templateKey: 'illness_recovery',
    name: 'Illness & Recovery Certificate',
    category: 'Recovery',
    defaultBodyText:
      'This is to certify that {PATIENT_NAME}, aged {AGE}, was suffering from {DIAGNOSIS} and was advised medical rest from {FROM_DATE} to {TO_DATE} ({REST_DAYS} days). On re-examination, the patient has clinically recovered and is declared fit to resume and join duties with effect from {JOINING_DATE}.',
  },
  {
    templateKey: 'general_fitness',
    name: 'General Health & Travel Fitness Certificate',
    category: 'General',
    defaultBodyText:
      'This is to certify that I have clinically examined {PATIENT_NAME}, aged {AGE}, for the period from {FROM_DATE} to {TO_DATE}. The patient is found to be in good physical and mental health, free from any contagious illness, and is declared fit to join duties on {JOINING_DATE}.',
  },
];

// Helper: Seed default templates only when collection is empty so deleted templates stay deleted
const ensureDefaultTemplates = async () => {
  const count = await CertificateTemplate.countDocuments();
  if (count === 0) {
    for (const tmpl of DEFAULT_TEMPLATES) {
      await CertificateTemplate.findOneAndUpdate(
        { templateKey: tmpl.templateKey },
        { $set: { defaultBodyText: tmpl.defaultBodyText, name: tmpl.name, category: tmpl.category } },
        { upsert: true }
      );
    }
  }
};

// Helper: Get next certificate ID (e.g. CERT-2026-0001) with collision-safe preview
export const getNextCertificateIdValue = async () => {
  const currentYear = new Date().getFullYear();
  const counterKey = `certId_${currentYear}`;

  let counter = await Counter.findOne({ id: counterKey });
  let nextSeq = counter ? counter.seq : 1;
  let certificateId = `CERT-${currentYear}-${String(nextSeq).padStart(4, '0')}`;

  while (await Certificate.exists({ certificateId })) {
    nextSeq += 1;
    certificateId = `CERT-${currentYear}-${String(nextSeq).padStart(4, '0')}`;
  }

  return certificateId;
};

// Helper: Increment and commit next certificate ID
export const incrementCertificateSeq = async () => {
  const currentYear = new Date().getFullYear();
  const counterKey = `certId_${currentYear}`;

  let counter = await Counter.findOne({ id: counterKey });
  let currentSeq = counter ? counter.seq : 1;
  let certificateId = `CERT-${currentYear}-${String(currentSeq).padStart(4, '0')}`;

  while (await Certificate.exists({ certificateId })) {
    currentSeq += 1;
    certificateId = `CERT-${currentYear}-${String(currentSeq).padStart(4, '0')}`;
  }

  await Counter.findOneAndUpdate(
    { id: counterKey },
    { $set: { seq: currentSeq + 1 } },
    { upsert: true, returnDocument: 'after' }
  );

  return certificateId;
};

// @desc    Preview next Certificate ID
// @route   GET /api/certificates/next-id
// @access  Private
export const getNextCertificateIdPreview = async (req, res) => {
  try {
    const nextId = await getNextCertificateIdValue();
    return res.status(200).json({
      success: true,
      nextCertId: nextId,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to generate next certificate ID preview',
      error: error.message,
    });
  }
};

// @desc    Get all certificate templates
// @route   GET /api/certificates/templates
// @access  Private
export const getCertificateTemplates = async (req, res) => {
  try {
    await ensureDefaultTemplates();
    const templates = await CertificateTemplate.find().sort({ createdAt: 1 }).lean();
    return res.status(200).json({
      success: true,
      count: templates.length,
      data: templates,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch templates',
      error: error.message,
    });
  }
};

// @desc    Add a new custom certificate template
// @route   POST /api/certificates/templates
// @access  Private
export const createCertificateTemplate = async (req, res) => {
  try {
    const { name, defaultBodyText, category = 'Custom' } = req.body;

    if (!name || !String(defaultBodyText || '').trim()) {
      return res.status(400).json({
        success: false,
        message: 'Template name and body text are required.',
      });
    }

    const templateKey = `custom_${Date.now()}`;
    const newTemplate = await CertificateTemplate.create({
      templateKey,
      name: name.trim(),
      category: category.trim(),
      defaultBodyText: String(defaultBodyText),
      isCustom: true,
    });

    return res.status(201).json({
      success: true,
      message: 'Certificate template created successfully',
      data: newTemplate,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to create certificate template',
      error: error.message,
    });
  }
};

// @desc    Delete a certificate template by ID or templateKey
// @route   DELETE /api/certificates/templates/:id
// @access  Private
export const deleteCertificateTemplate = async (req, res) => {
  try {
    const { id } = req.params;
    const deleted =
      (await CertificateTemplate.findOneAndDelete({ templateKey: id })) ||
      (await CertificateTemplate.findByIdAndDelete(id).catch(() => null));

    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Certificate template not found.',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Certificate template deleted successfully',
      data: deleted,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to delete certificate template',
      error: error.message,
    });
  }
};

const formatCertificate = (c) => {
  if (!c) return c;
  const obj = typeof c.toObject === 'function' ? c.toObject() : { ...c };
  const pat = obj.patientRef && typeof obj.patientRef === 'object' ? obj.patientRef : null;
  const doc = obj.doctorRef && typeof obj.doctorRef === 'object' ? obj.doctorRef : null;
  return {
    ...obj,
    patientRef: pat ? pat._id : obj.patientRef || null,
    doctorRef: doc ? doc._id : obj.doctorRef || null,
    patientName: pat?.name || obj.patientName || '',
    age: pat?.age || obj.age || '',
    gender: pat?.gender || obj.gender || 'Male',
    clinicName: doc?.clinicName || obj.clinicName || '',
    clinicAddress: doc?.address || obj.clinicAddress || '',
    doctorName: doc?.name || obj.doctorName || '',
    doctorRegNo: doc?.regNo || obj.doctorRegNo || '',
    doctorQualifications: doc?.specialization || obj.doctorQualifications || '',
  };
};

// @desc    Issue a new Medical Certificate
// @route   POST /api/certificates
// @access  Private
export const issueCertificate = async (req, res) => {
  try {
    const {
      patientId,
      patientName,
      age,
      gender,
      templateId,
      templateName,
      medicalDiagnosis,
      fromDate,
      toDate,
      joiningDate,
      restDays,
      showDatesSummaryBox,
      bodyText,
      digitalSignature,
    } = req.body;

    // 1. Validation
    if (!patientName || !patientName.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Patient Name is required.',
      });
    }

    // Check if patient exists in MongoDB records (by ID or case-insensitive Name)
    let patientExists = null;
    if (patientId && patientId.trim()) {
      patientExists = await Patient.findOne({ patientId: patientId.trim() });
    }
    if (!patientExists && patientName.trim()) {
      const escaped = patientName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      patientExists = await Patient.findOne({
        name: { $regex: new RegExp(`^${escaped}$`, 'i') },
      });
    }

    // Assign registered patientId or generate OPD ID for walk-in
    const assignedPatientId =
      patientExists?.patientId ||
      (patientId && patientId.trim() ? patientId.trim() : `P-OPD-${Date.now().toString().slice(-4)}`);

    if (!medicalDiagnosis || !medicalDiagnosis.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Medical diagnosis is required.',
      });
    }

    if (!fromDate || !toDate) {
      return res.status(400).json({
        success: false,
        message: 'From Date and To Date are required.',
      });
    }

    // 2. Fetch doctor profile & template ref
    const [doctor, tmplDoc] = await Promise.all([
      Doctor.findOne(),
      templateId ? CertificateTemplate.findOne({ templateKey: templateId }).select('_id').lean() : Promise.resolve(null),
    ]);

    // 3. Atomically generate unique Certificate ID (collision-safe)
    const currentYear = new Date().getFullYear();
    const counterKey = `certId_${currentYear}`;
    let counter = await Counter.findOne({ id: counterKey });
    let currentSeq = counter ? counter.seq : 1;
    let certificateId = `CERT-${currentYear}-${String(currentSeq).padStart(4, '0')}`;

    while (await Certificate.exists({ certificateId })) {
      currentSeq += 1;
      certificateId = `CERT-${currentYear}-${String(currentSeq).padStart(4, '0')}`;
    }

    await Counter.findOneAndUpdate(
      { id: counterKey },
      { $set: { seq: currentSeq + 1 } },
      { upsert: true, returnDocument: 'after' }
    );

    if (!bodyText || !String(bodyText).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Certificate body text is required.',
      });
    }

    // 4. Create Certificate Record using ObjectId refs (no duplicated patient/doctor snapshots)
    const certificate = await Certificate.create({
      certificateId,
      patientId: assignedPatientId,
      patientRef: patientExists?._id || null,
      doctorRef: doctor?._id || null,
      templateRef: tmplDoc?._id || null,
      templateId: templateId || 'fitness',
      templateName: templateName || 'Medical Fitness Certificate',
      medicalDiagnosis: medicalDiagnosis.trim(),
      fromDate,
      toDate,
      joiningDate: joiningDate || '',
      restDays: Number(restDays) || 1,
      showDatesSummaryBox: showDatesSummaryBox !== false,
      bodyText: String(bodyText),
      digitalSignature: digitalSignature || '',
      issueDate: new Date().toISOString().split('T')[0],
      status: 'Issued',
    });

    const populatedCert = await Certificate.findById(certificate._id)
      .populate('patientRef', 'patientId name age gender')
      .populate('doctorRef', 'name clinicName address specialization regNo')
      .lean();

    return res.status(201).json({
      success: true,
      message: `Medical Certificate ${certificateId} issued successfully!`,
      data: formatCertificate(populatedCert || certificate),
    });
  } catch (error) {
    console.error('Issue certificate error:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to issue medical certificate',
      error: error.message,
    });
  }
};

// @desc    Get all issued medical certificates with search & filter
// @route   GET /api/certificates
// @access  Private
export const getCertificates = async (req, res) => {
  try {
    const { search, page = 1, limit = 10 } = req.query;
    const query = {};

    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      const matchedPats = await Patient.find({ name: regex }).select('_id').lean();
      const matchedPatIds = matchedPats.map((p) => p._id);
      query.$or = [
        { certificateId: regex },
        { patientId: regex },
        { medicalDiagnosis: regex },
        { templateName: regex },
        ...(matchedPatIds.length > 0 ? [{ patientRef: { $in: matchedPatIds } }] : []),
      ];
    }

    const pageNum = parseInt(page, 10) || 1;
    const limitNum = parseInt(limit, 10) || 10;
    const skip = (pageNum - 1) * limitNum;

    const total = await Certificate.countDocuments(query);
    const certificates = await Certificate.find(query)
      .populate('patientRef', 'patientId name age gender')
      .populate('doctorRef', 'name clinicName address specialization regNo')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limitNum)
      .lean();

    return res.status(200).json({
      success: true,
      data: certificates.map(formatCertificate),
      pagination: {
        total,
        page: pageNum,
        pages: Math.ceil(total / limitNum) || 1,
        limit: limitNum,
      },
    });
  } catch (error) {
    console.error('Get certificates error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch certificates',
      error: error.message,
    });
  }
};

// @desc    Verify Certificate authenticity by Certificate ID
// @route   GET /api/certificates/verify/:certId
// @access  Public / Private
export const verifyCertificate = async (req, res) => {
  try {
    const { certId } = req.params;
    const rawCert = await Certificate.findOne({
      certificateId: certId.trim().toUpperCase(),
    })
      .populate('patientRef', 'patientId name age gender')
      .populate('doctorRef', 'name clinicName address specialization regNo')
      .lean();

    if (!rawCert) {
      return res.status(404).json({
        success: false,
        isVerified: false,
        message: `Certificate ID "${certId}" was NOT found in the clinic records. Document is invalid or unverified.`,
      });
    }

    const certificate = formatCertificate(rawCert);

    return res.status(200).json({
      success: true,
      isVerified: true,
      message: 'Official Verifiable Medical Certificate Confirmed',
      certificate: {
        certificateId: certificate.certificateId,
        patientName: certificate.patientName,
        patientId: certificate.patientId,
        diagnosis: certificate.medicalDiagnosis,
        templateName: certificate.templateName,
        validityPeriod: `${certificate.fromDate} to ${certificate.toDate}`,
        restDays: certificate.restDays,
        joiningDate: certificate.joiningDate || '',
        issueDate: certificate.issueDate,
        doctorName: certificate.doctorName,
        clinicName: certificate.clinicName,
        status: certificate.status,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to verify certificate',
      error: error.message,
    });
  }
};

// @desc    Delete / Cancel a Certificate
// @route   DELETE /api/certificates/:id
// @access  Private
export const deleteCertificate = async (req, res) => {
  try {
    const { id } = req.params;
    const cert = await Certificate.findByIdAndDelete(id);
    if (!cert) {
      return res.status(404).json({
        success: false,
        message: 'Certificate not found',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Certificate deleted successfully',
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to delete certificate',
      error: error.message,
    });
  }
};

