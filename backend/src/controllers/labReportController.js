import LabReport from '../models/LabReport.js';
import Counter from '../models/Counter.js';

// Helper: Generate next Lab Report ID (e.g. REP-2026-0001)
export const getNextReportId = async () => {
  const currentYear = new Date().getFullYear();
  const counterId = `labReport_${currentYear}`;

  let counter = await Counter.findOne({ id: counterId });
  if (!counter) {
    counter = await Counter.create({ id: counterId, seq: 1 });
    return `REP-${currentYear}-0001`;
  }

  counter.seq += 1;
  await counter.save();
  const seqStr = String(counter.seq).padStart(4, '0');
  return `REP-${currentYear}-${seqStr}`;
};

// Helper: Compile short summary of non-empty findings for case sheet
export const generateLabSummary = (data) => {
  const parts = [];
  const v = data.values && typeof data.values === 'object' ? data.values : {};
  const h = data.hematology || {};
  const g = data.bloodGlucoseRenal || {};
  const t = data.thyroid || {};

  const pick = (k, legacyObj) => v[k] || legacyObj[k] || '';

  const cbcParts = [];
  if (pick('hb', h)) cbcParts.push(`Hb ${pick('hb', h)}`);
  if (pick('wbc', h)) cbcParts.push(`WBC ${pick('wbc', h)}`);
  if (pick('platelet', h)) cbcParts.push(`Plat ${pick('platelet', h)}`);
  if (pick('esr', h)) cbcParts.push(`ESR ${pick('esr', h)}`);
  if (cbcParts.length) parts.push(`CBC: ${cbcParts.join(', ')}`);

  const gParts = [];
  if (pick('rbs', g)) gParts.push(`RBS ${pick('rbs', g)}`);
  if (pick('fbs', g)) gParts.push(`FBS ${pick('fbs', g)}`);
  if (pick('ppbs', g) || v.pp2bs) gParts.push(`PPBS ${pick('ppbs', g) || v.pp2bs}`);
  if (pick('screatinin', g)) gParts.push(`S.Creat ${pick('screatinin', g)}`);
  if (pick('vitb12', g)) gParts.push(`Vit B12 ${pick('vitb12', g)}`);
  if (gParts.length) parts.push(`Renal/Sugar: ${gParts.join(', ')}`);

  const tParts = [];
  if (pick('t3', t)) tParts.push(`T3 ${pick('t3', t)}`);
  if (pick('t4', t)) tParts.push(`T4 ${pick('t4', t)}`);
  if (pick('tsh', t)) tParts.push(`TSH ${pick('tsh', t)}`);
  if (tParts.length) parts.push(`Thyroid: ${tParts.join(', ')}`);

  const f = data.findings && typeof data.findings === 'object' ? data.findings : {};
  for (const [fk, fv] of Object.entries(f)) {
    if (fv && String(fv).trim()) {
      const txt = String(fv).trim();
      parts.push(`${fk.toUpperCase()}: ${txt.slice(0, 40)}${txt.length > 40 ? '...' : ''}`);
    }
  }
  for (const item of data.specialFindings || []) {
    if (item.notes && item.notes.trim()) {
      parts.push(`${item.title}: ${item.notes.trim().slice(0, 40)}${item.notes.trim().length > 40 ? '...' : ''}`);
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
      hematology,
      bloodGlucoseRenal,
      differentialWbc,
      thyroid,
      values,
      findings,
      visitId,
    } = req.body;

    if (!patientId || !patientName) {
      return res.status(400).json({
        success: false,
        message: 'Patient ID and Name are required.',
      });
    }

    const reportId = await getNextReportId();
    const mergedValues = {
      ...(hematology || {}),
      ...(bloodGlucoseRenal || {}),
      ...(differentialWbc || {}),
      ...(thyroid || {}),
      ...(values || {}),
    };
    const summary = generateLabSummary({ ...req.body, values: mergedValues });

    const report = await LabReport.create({
      reportId,
      patientId,
      familyId: familyId || '',
      patientName: patientName.trim(),
      labName: labName ? labName.trim() : 'Diagnostic Laboratory Name',
      doctorName: doctorName ? doctorName.trim() : 'Dr. Chirag Paghdal',
      entryDate: entryDate || new Date().toISOString().split('T')[0],
      values: mergedValues,
      findings: findings || {},
      summary,
      visitId: visitId || null,
    });

    return res.status(201).json({
      success: true,
      message: 'Lab report created successfully.',
      data: report,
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
      query.$or = [
        { reportId: regex },
        { patientName: regex },
        { summary: regex },
      ];
    }

    if (startDate || endDate) {
      query.entryDate = {};
      if (startDate) query.entryDate.$gte = startDate;
      if (endDate) query.entryDate.$lte = endDate;
    }

    const reports = await LabReport.find(query).sort({ createdAt: -1 });

    return res.status(200).json({
      success: true,
      count: reports.length,
      data: reports,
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
      report = await LabReport.findById(id);
    }
    if (!report) {
      report = await LabReport.findOne({ reportId: id });
    }

    if (!report) {
      return res.status(404).json({
        success: false,
        message: 'Lab report not found.',
      });
    }

    return res.status(200).json({
      success: true,
      data: report,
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

