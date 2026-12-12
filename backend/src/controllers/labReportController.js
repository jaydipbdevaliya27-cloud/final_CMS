import LabReport from '../models/LabReport.js';
import Counter from '../models/Counter.js';
import Patient from '../models/Patient.js';
import Family from '../models/Family.js';
import Doctor from '../models/Doctor.js';

const formatLabReport = (r) => {
  if (!r) return r;
  const obj = typeof r.toObject === 'function' ? r.toObject() : { ...r };
  const pat = obj.patientRef && typeof obj.patientRef === 'object' ? obj.patientRef : null;
  const fam = obj.familyRef && typeof obj.familyRef === 'object' ? obj.familyRef : null;
  const doc = obj.doctorRef && typeof obj.doctorRef === 'object' ? obj.doctorRef : null;
  return {
    ...obj,
    patientRef: pat ? pat._id : obj.patientRef || null,
    familyRef: fam ? fam._id : obj.familyRef || null,
    doctorRef: doc ? doc._id : obj.doctorRef || null,
    patientName: pat?.name || obj.patientName || '',
    familyId: fam?.familyId || obj.familyId || '',
    doctorName: doc?.name || obj.doctorName || 'Dr. Chirag Paghdal',
  };
};

// Helper: Generate next Lab Report ID (e.g. REP-2026-0001)
export const getNextReportId = async () => {
  const currentYear = new Date().getFullYear();
  const counterId = `labReport_${currentYear}`;

  let counter = await Counter.findOne({ id: counterId });
  let nextSeq = counter ? counter.seq + 1 : 1;
  let reportId = `REP-${currentYear}-${String(nextSeq).padStart(4, '0')}`;

  while (await LabReport.exists({ reportId })) {
    nextSeq += 1;
    reportId = `REP-${currentYear}-${String(nextSeq).padStart(4, '0')}`;
  }

  await Counter.findOneAndUpdate(
    { id: counterId },
    { $set: { seq: nextSeq } },
    { upsert: true }
  );

  return reportId;
};

// Helper: Compile short summary of non-empty findings for case sheet
export const generateLabSummary = (data) => {
  const parts = [];
  const v = data.values && typeof data.values === 'object' ? data.values : {};

  const cbcParts = [];
  if (v.hb) cbcParts.push(`Hb ${v.hb}`);
  if (v.wbc) cbcParts.push(`WBC ${v.wbc}`);
  if (v.platelet) cbcParts.push(`Plat ${v.platelet}`);
  if (v.esr) cbcParts.push(`ESR ${v.esr}`);
  if (cbcParts.length) parts.push(`CBC: ${cbcParts.join(', ')}`);

  const gParts = [];
  if (v.rbs) gParts.push(`RBS ${v.rbs}`);
  if (v.fbs) gParts.push(`FBS ${v.fbs}`);
  if (v.pp2bs || v.ppbs) gParts.push(`PPBS ${v.pp2bs || v.ppbs}`);
  if (v.creatinine || v.screatinin) gParts.push(`S.Creat ${v.creatinine || v.screatinin}`);
  if (v.vitb12) gParts.push(`Vit B12 ${v.vitb12}`);
  if (gParts.length) parts.push(`Renal/Sugar: ${gParts.join(', ')}`);

  const tParts = [];
  if (v.t3) tParts.push(`T3 ${v.t3}`);
  if (v.t4) tParts.push(`T4 ${v.t4}`);
  if (v.tsh) tParts.push(`TSH ${v.tsh}`);
  if (tParts.length) parts.push(`Thyroid: ${tParts.join(', ')}`);

  const f = data.findings && typeof data.findings === 'object' ? data.findings : {};
  for (const [fk, fv] of Object.entries(f)) {
    if (fv && String(fv).trim()) {
      const txt = String(fv).trim();
      parts.push(`${fk.toUpperCase()}: ${txt.slice(0, 40)}${txt.length > 40 ? '...' : ''}`);
    }
  }

  if (parts.length === 0 && Object.keys(v).length > 0) {
    const filled = Object.entries(v)
      .filter(([, val]) => val !== undefined && val !== null && String(val).trim() !== '')
      .slice(0, 6)
      .map(([k, val]) => `${k.toUpperCase()} ${String(val).trim()}`);
    if (filled.length) parts.push(filled.join(', '));
  }

  return parts.join(' | ') || 'Routine Investigation Complete';
};

// @desc    Create new Lab Investigation Report
// @route   POST /api/lab-reports
// @access  Private
export const createLabReport = async (req, res) => {
  try {
    const {
      patientId,
      familyId,
      patientName,
      labName,
      doctorName,
      entryDate,
      values,
      findings,
      visitId,
    } = req.body;

    if (!patientId) {
      return res.status(400).json({
        success: false,
        message: 'Patient ID is required.',
      });
    }

    const reportId = await getNextReportId();
    const cleanValues = values && typeof values === 'object' ? values : {};
    const summary = generateLabSummary({ values: cleanValues, findings });

    const [patDoc, famDoc, docDoc] = await Promise.all([
      Patient.findOne({ patientId }).select('_id familyRef').lean(),
      familyId ? Family.findOne({ familyId }).select('_id').lean() : Promise.resolve(null),
      Doctor.findOne().select('_id').lean(),
    ]);

    const report = await LabReport.create({
      reportId,
      patientId,
      patientRef: patDoc?._id || null,
      familyRef: famDoc?._id || patDoc?.familyRef || null,
      doctorRef: docDoc?._id || null,
      labName: labName ? labName.trim() : 'Diagnostic Laboratory Name',
      entryDate: entryDate || new Date().toISOString().split('T')[0],
      values: cleanValues,
      findings: findings || {},
      summary,
      visitId: visitId || null,
    });

    const populated = await LabReport.findById(report._id)
      .populate('patientRef', 'patientId name')
      .populate('familyRef', 'familyId headName')
      .populate('doctorRef', 'name')
      .lean();

    return res.status(201).json({
      success: true,
      message: 'Lab report created successfully.',
      data: formatLabReport(populated || report),
    });
  } catch (error) {
    console.error('Error creating lab report:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to create lab report.',
      error: error.message,
    });
  }
};

// @desc    Update an existing lab report
// @route   PUT /api/lab-reports/:id
// @access  Private
export const updateLabReport = async (req, res) => {
  try {
    const {
      labName,
      entryDate,
      values,
      findings,
    } = req.body;

    const existing = await LabReport.findById(req.params.id);
    if (!existing) {
      return res.status(404).json({
        success: false,
        message: 'Lab report not found.',
      });
    }

    const cleanValues = values && typeof values === 'object' ? values : existing.values || {};
    const cleanFindings = findings && typeof findings === 'object' ? findings : existing.findings || {};
    const summary = generateLabSummary({ values: cleanValues, findings: cleanFindings });

    if (labName !== undefined) existing.labName = String(labName || '').trim();
    if (entryDate !== undefined) existing.entryDate = entryDate || existing.entryDate;
    existing.values = cleanValues;
    existing.findings = cleanFindings;
    existing.summary = summary;

    await existing.save();

    const populated = await LabReport.findById(existing._id)
      .populate('patientRef', 'patientId name')
      .populate('familyRef', 'familyId headName')
      .populate('doctorRef', 'name')
      .lean();

    return res.status(200).json({
      success: true,
      message: 'Lab report updated successfully.',
      data: formatLabReport(populated || existing.toObject()),
    });
  } catch (error) {
    console.error('Error updating lab report:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update lab report.',
      error: error.message,
    });
  }
};

// @desc    Get all Lab Investigation Reports with optional patientId / search filter
// @route   GET /api/lab-reports
// @access  Private
export const getLabReports = async (req, res) => {
  try {
    const { patientId, search, startDate, endDate } = req.query;
    const query = {};

    if (patientId) {
      query.patientId = patientId;
    }

    if (search && search.trim()) {
      const regex = new RegExp(search.trim(), 'i');
      const matchedPats = await Patient.find({ name: regex }).select('_id').lean();
      const matchedPatIds = matchedPats.map((p) => p._id);
      query.$or = [
        { reportId: regex },
        { patientId: regex },
        { summary: regex },
        ...(matchedPatIds.length > 0 ? [{ patientRef: { $in: matchedPatIds } }] : []),
      ];
    }

    if (startDate || endDate) {
      query.entryDate = {};
      if (startDate) query.entryDate.$gte = startDate;
      if (endDate) query.entryDate.$lte = endDate;
    }

    const reports = await LabReport.find(query)
      .populate('patientRef', 'patientId name')
      .populate('familyRef', 'familyId headName')
      .populate('doctorRef', 'name')
      .sort({ createdAt: -1 })
      .lean();

    const formatted = reports.map(formatLabReport);

    return res.status(200).json({
      success: true,
      count: formatted.length,
      data: formatted,
    });
  } catch (error) {
    console.error('Error fetching lab reports:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve lab reports.',
      error: error.message,
    });
  }
};

// @desc    Get single Lab Report by ID
// @route   GET /api/lab-reports/:id
// @access  Private
export const getLabReportById = async (req, res) => {
  try {
    const { id } = req.params;
    let report = null;

    if (id.match(/^[0-9a-fA-F]{24}$/)) {
      report = await LabReport.findById(id)
        .populate('patientRef', 'patientId name')
        .populate('familyRef', 'familyId headName')
        .populate('doctorRef', 'name')
        .lean();
    }
    if (!report) {
      report = await LabReport.findOne({ reportId: id })
        .populate('patientRef', 'patientId name')
        .populate('familyRef', 'familyId headName')
        .populate('doctorRef', 'name')
        .lean();
    }

    if (!report) {
      return res.status(404).json({
        success: false,
        message: 'Lab report not found.',
      });
    }

    return res.status(200).json({
      success: true,
      data: formatLabReport(report),
    });
  } catch (error) {
    console.error('Error fetching lab report details:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve lab report details.',
      error: error.message,
    });
  }
};

// @desc    Delete Lab Report by ID
// @route   DELETE /api/lab-reports/:id
// @access  Private
export const deleteLabReport = async (req, res) => {
  try {
    const { id } = req.params;
    const report = await LabReport.findByIdAndDelete(id);

    if (!report) {
      return res.status(404).json({
        success: false,
        message: 'Lab report not found or already deleted.',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Lab report deleted successfully.',
    });
  } catch (error) {
    console.error('Error deleting lab report:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete lab report.',
      error: error.message,
    });
  }
};

