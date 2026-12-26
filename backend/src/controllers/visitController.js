import mongoose from 'mongoose';
import Visit from '../models/Visit.js';
import Patient from '../models/Patient.js';
import Family from '../models/Family.js';
import LabReport from '../models/LabReport.js';
import Doctor from '../models/Doctor.js';
import { autoSaveMasterItem } from './masterDataController.js';
import { getNextReportId, generateLabSummary } from './labReportController.js';
import { getNextFamilyIdValue } from './familyController.js';
import { escapeRegex } from '../utils/searchHelpers.js';
import { toUpperTrim, toUpperArray, parseClientTimestamp } from '../utils/textUtils.js';

// Helper to recalculate dues and deposits for patient & family concurrently using fast aggregation
export const recalculateDues = async (patientId, familyId, additionalPatientUpdates = {}) => {
  try {
    const famDoc = familyId ? await Family.findOne({ familyId }).select('_id').lean() : null;
    const [patientAgg, familyAgg] = await Promise.all([
      Visit.aggregate([
        { $match: { patientId } },
        { $group: { _id: null, totalCharge: { $sum: '$charge' }, totalReceived: { $sum: '$received' } } },
      ]),
      famDoc?._id
        ? Visit.aggregate([
            { $match: { familyRef: famDoc._id } },
            { $group: { _id: null, totalCharge: { $sum: '$charge' }, totalReceived: { $sum: '$received' } } },
          ])
        : Promise.resolve([]),
    ]);

    const pCharge = patientAgg[0]?.totalCharge || 0;
    const pReceived = patientAgg[0]?.totalReceived || 0;
    const rawPatientDue = pCharge - pReceived;
    const patientDue = rawPatientDue > 0 ? rawPatientDue : 0;
    const patientDeposit = rawPatientDue < 0 ? Math.abs(rawPatientDue) : 0;

    const fCharge = familyAgg[0]?.totalCharge || 0;
    const fReceived = familyAgg[0]?.totalReceived || 0;
    const rawFamDue = fCharge - fReceived;
    const famDue = rawFamDue > 0 ? rawFamDue : 0;
    const famDeposit = rawFamDue < 0 ? Math.abs(rawFamDue) : 0;

    const patientUpdatePayload = {
      totalDue: patientDue,
      deposit: patientDeposit,
      ...additionalPatientUpdates,
    };

    const updatePromises = [
      Patient.findOneAndUpdate({ patientId }, patientUpdatePayload),
    ];
    if (familyId) {
      updatePromises.push(
        Family.findOneAndUpdate(
          { familyId },
          { familyDue: famDue, familyDeposit: famDeposit }
        )
      );
    }

    await Promise.all(updatePromises);

    return { patientDue, patientDeposit, famDue, famDeposit };
  } catch (err) {
    console.error('Error recalculating dues:', err.message);
    return { patientDue: 0, patientDeposit: 0, famDue: 0, famDeposit: 0 };
  }
};

// Helper to auto-save terms to Master Data in parallel
const dispatchAutoSaveMasterData = async (complaint, investigation, cleanPrescriptions, cleanTreatments, ipdDetails, dietary, reqBody, allergies) => {
  try {
    const tasks = [];
    if (complaint && typeof complaint === 'string') {
      complaint.split(',').forEach((c) => { if (c.trim()) tasks.push(autoSaveMasterItem('complaint', c.trim())); });
    }
    if (investigation && typeof investigation === 'string') {
      investigation.split(',').forEach((i) => { if (i.trim()) tasks.push(autoSaveMasterItem('investigation', i.trim())); });
    }
    if (Array.isArray(reqBody?.investigationList)) {
      reqBody.investigationList.forEach((inv) => {
        if (inv?.reportType && String(inv.reportType).trim()) {
          tasks.push(autoSaveMasterItem('investigation', String(inv.reportType).trim()));
        }
        if (inv?.labName && String(inv.labName).trim()) {
          tasks.push(autoSaveMasterItem('lab_name', String(inv.labName).trim()));
        }
      });
    }
    if (Array.isArray(cleanPrescriptions)) {
      cleanPrescriptions.forEach((rx) => {
        if (rx.medicine) tasks.push(autoSaveMasterItem('medicine', rx.medicine));
        if (rx.timing === 'SOS' && rx.sosInstruction && rx.sosInstruction.trim()) {
          tasks.push(autoSaveMasterItem('sos', rx.sosInstruction.trim()));
        }
      });
    }
    if (Array.isArray(cleanTreatments)) {
      cleanTreatments.forEach((tr) => { if (tr.item) tasks.push(autoSaveMasterItem('medicine', tr.item)); });
    }
    if (Array.isArray(ipdDetails)) {
      ipdDetails.forEach((ipdItem) => {
        const itemVal = typeof ipdItem === 'string' ? ipdItem : ipdItem?.item;
        if (itemVal && itemVal.trim()) tasks.push(autoSaveMasterItem('ipd', itemVal.trim()));
      });
    }
    if (dietary && typeof dietary === 'string') {
      dietary.split(',').forEach((d) => { if (d.trim()) tasks.push(autoSaveMasterItem('dietary', d.trim())); });
    }
    const areaToSave = (reqBody.area && typeof reqBody.area === 'string' && reqBody.area.trim()) || '';
    if (areaToSave) {
      tasks.push(autoSaveMasterItem('area', areaToSave));
    }
    if (Array.isArray(allergies)) {
      allergies.forEach((alg) => {
        if (typeof alg === 'string' && alg.trim()) tasks.push(autoSaveMasterItem('allergy', alg.trim()));
      });
    }
    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
  } catch (e) {
    // Non-critical background task
  }
};

// @desc    Record a new Patient Visit & Prescription
// @route   POST /api/visits
// @access  Private
export const recordVisit = async (req, res) => {
  try {
    const {
      patientId,
      familyId,
      patientName,
      visitDate,
      bp,
      sugar,
      other,
      reference,
      investigation,
      investigationList,
      complaint,
      complaintList,
      treatments,
      prescriptions,
      dietary,
      ipdDetails,
      allergies,
      charge,
      received,
      labReport,
      createdAt: rawCreatedAt,
    } = req.body;
    const offlineCreatedAt = parseClientTimestamp(rawCreatedAt);
    const createdTimestampFields = offlineCreatedAt
      ? { createdAt: offlineCreatedAt, updatedAt: offlineCreatedAt }
      : {};

    let finalPatientId = patientId;
    let finalFamilyId = familyId;

    // Auto-create Family and/or Patient if new unregistered patient
    if ((!finalPatientId || finalPatientId === 'NEW' || !finalFamilyId || finalFamilyId === 'NEW') && patientName && patientName.trim()) {
      try {
        const cleanPatName = toUpperTrim(patientName);
        const requestedHeadName = (req.body.familyHeadName && String(req.body.familyHeadName).trim())
          ? toUpperTrim(req.body.familyHeadName)
          : '';

        // Case 0: Unlinked individual patient (no Family Head provided)
        if (finalFamilyId === 'UNLINKED' || (!requestedHeadName && (!finalFamilyId || finalFamilyId === 'NEW'))) {
          const existingInd = await Patient.findOne({
            familyId: '',
            name: new RegExp(`^${escapeRegex(cleanPatName)}$`, 'i'),
          }).lean();

          if (existingInd) {
            finalPatientId = existingInd.patientId;
            finalFamilyId = '';
          } else {
            const existingIndCount = await Patient.countDocuments({ patientId: { $regex: /^P-IND-/ } });
            let nextSeq = existingIndCount + 1;
            let patId = `P-IND-${nextSeq}`;
            while (await Patient.exists({ patientId: patId })) {
              nextSeq += 1;
              patId = `P-IND-${nextSeq}`;
            }

            await Patient.create({
              patientId: patId,
              familyId: '',
              name: cleanPatName,
              isHead: false,
              relation: 'INDIVIDUAL',
              phone: req.body.phone ? String(req.body.phone).trim() : '',
              houseNo: toUpperTrim(req.body.houseNo),
              area: toUpperTrim(req.body.area),
              age: toUpperTrim(req.body.age),
              dob: req.body.dob || '',
              ageRecordedAt: req.body.age ? new Date() : null,
              gender: req.body.gender ? String(req.body.gender).trim() : '',
              allergies: toUpperArray(allergies),
              ...createdTimestampFields,
            });
            finalPatientId = patId;
            finalFamilyId = '';
          }
        } else {

        // Case A: Joining an EXISTING Family Head
        if (finalFamilyId && finalFamilyId !== 'NEW') {
          const existingFamily = await Family.findOne({ familyId: finalFamilyId });
          if (existingFamily) {
            const existingMember = await Patient.findOne({
              familyId: finalFamilyId,
              name: new RegExp(`^${escapeRegex(cleanPatName)}$`, 'i'),
            }).lean();

            if (existingMember) {
              finalPatientId = existingMember.patientId;
            } else {
              const existingCount = await Patient.countDocuments({ familyId: finalFamilyId });
              let nextSeq = existingCount + 1;
              let patId = `P-${finalFamilyId}-${nextSeq}`;
              while (await Patient.exists({ patientId: patId })) {
                nextSeq += 1;
                patId = `P-${finalFamilyId}-${nextSeq}`;
              }

              await Patient.create({
                patientId: patId,
                familyId: finalFamilyId,
                familyRef: existingFamily._id,
                name: cleanPatName,
                isHead: false,
                relation: 'MEMBER',
                phone: req.body.phone ? String(req.body.phone).trim() : (existingFamily.phone || ''),
                houseNo: toUpperTrim(req.body.houseNo) || toUpperTrim(existingFamily.houseNo),
                area: toUpperTrim(req.body.area) || toUpperTrim(existingFamily.area),
                age: toUpperTrim(req.body.age),
                dob: req.body.dob || '',
                ageRecordedAt: req.body.age ? new Date() : null,
                gender: req.body.gender ? String(req.body.gender).trim() : '',
                allergies: toUpperArray(allergies),
                ...createdTimestampFields,
              });
              existingFamily.membersCount = nextSeq;
              await existingFamily.save();
              finalPatientId = patId;
            }
          } else {
            finalFamilyId = 'NEW';
          }
        }

        // Case B: Creating a BRAND NEW Family (either self as head, or a different new family head)
        if (!finalFamilyId || finalFamilyId === 'NEW') {
          const nextFamId = await getNextFamilyIdValue();
          const isSameAsPatient = requestedHeadName.toUpperCase() === cleanPatName.toUpperCase();

          const createdFam = await Family.create({
            familyId: nextFamId,
            headName: requestedHeadName,
            phone: req.body.phone ? String(req.body.phone).trim() : '',
            area: toUpperTrim(req.body.area),
            membersCount: isSameAsPatient ? 1 : 2,
          });

          if (isSameAsPatient) {
            const patId = `P-${nextFamId}-1`;
            const headPat = await Patient.create({
              patientId: patId,
              familyId: nextFamId,
              familyRef: createdFam._id,
              name: cleanPatName,
              isHead: true,
              relation: 'SELF',
              phone: req.body.phone ? String(req.body.phone).trim() : '',
              houseNo: toUpperTrim(req.body.houseNo),
              area: toUpperTrim(req.body.area),
              age: toUpperTrim(req.body.age),
              dob: req.body.dob || '',
              ageRecordedAt: req.body.age ? new Date() : null,
              gender: req.body.gender ? String(req.body.gender).trim() : '',
              allergies: toUpperArray(allergies),
            });
            await Family.findByIdAndUpdate(createdFam._id, { $set: { headPatientId: headPat._id } });
            finalPatientId = patId;
          } else {
            // Create the new Family Head first, then the patient as a member under that family
            const headPatId = `P-${nextFamId}-1`;
            const headPat = await Patient.create({
              patientId: headPatId,
              familyId: nextFamId,
              familyRef: createdFam._id,
              name: requestedHeadName,
              isHead: true,
              relation: 'SELF',
              phone: req.body.phone ? String(req.body.phone).trim() : '',
              houseNo: toUpperTrim(req.body.houseNo),
              area: toUpperTrim(req.body.area),
              gender: '',
            });
            await Family.findByIdAndUpdate(createdFam._id, { $set: { headPatientId: headPat._id } });

            const memberPatId = `P-${nextFamId}-2`;
            await Patient.create({
              patientId: memberPatId,
              familyId: nextFamId,
              familyRef: createdFam._id,
              name: cleanPatName,
              isHead: false,
              relation: 'MEMBER',
              phone: req.body.phone ? String(req.body.phone).trim() : '',
              houseNo: toUpperTrim(req.body.houseNo),
              area: toUpperTrim(req.body.area),
              age: toUpperTrim(req.body.age),
              dob: req.body.dob || '',
              ageRecordedAt: req.body.age ? new Date() : null,
              gender: req.body.gender ? String(req.body.gender).trim() : '',
              allergies: toUpperArray(allergies),
            });
            finalPatientId = memberPatId;
          }
          finalFamilyId = nextFamId;
        }
        }
      } catch (autoErr) {
        console.error('Error auto-creating patient in recordVisit:', autoErr.message);
      }
    }

    if (!finalPatientId) {
      return res.status(400).json({
        success: false,
        message: 'Patient ID is required',
      });
    }

    const numCharge = Math.max(0, Number(charge) || 0);
    const numReceived = Math.max(0, Number(received) || 0);
    const numDue = Math.max(0, numCharge - numReceived);

    // Format clean investigation list and summary string
    const cleanInvList = Array.isArray(investigationList) && investigationList.length > 0
      ? investigationList
          .filter((i) => i && (i.reportType || typeof i === 'string'))
          .map((i) => ({
            id: String(i.id || Date.now() + '-' + Math.random()),
            reportType: String(i.reportType || i).trim().toUpperCase(),
            labName: String(i.labName || '').trim().toUpperCase(),
          }))
      : (investigation && typeof investigation === 'string'
          ? investigation.split(',').map((s, idx) => ({ id: `${Date.now()}-${idx}`, reportType: s.trim().toUpperCase(), labName: '' })).filter((i) => i.reportType)
          : []);

    const cleanInvString = investigation && investigation.trim()
      ? investigation.trim().toUpperCase()
      : cleanInvList.map((i) => i.reportType).join(', ');

    // Format clean complaint list and summary string
    const cleanCompList = Array.isArray(complaintList) && complaintList.length > 0
      ? complaintList.map((c) => String(c).trim().toUpperCase()).filter(Boolean)
      : (complaint && typeof complaint === 'string'
          ? complaint.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean)
          : []);

    const cleanCompString = complaint && complaint.trim()
      ? complaint.trim().toUpperCase()
      : cleanCompList.join(', ');

    // Format clean IPD details (injections, IV bottles, procedures)
    const cleanIpdList = toUpperArray(ipdDetails);

    // Format clean treatments and prescriptions arrays
    const cleanTreatments = Array.isArray(treatments)
      ? treatments
          .filter((t) => t.item && t.item.trim())
          .map((t) => ({
            ...t,
            item: toUpperTrim(t.item),
            qty: toUpperTrim(t.qty || '1'),
            morning: toUpperTrim(t.morning || '1'),
            noon: toUpperTrim(t.noon || '0'),
            evening: toUpperTrim(t.evening || '1'),
          }))
      : [];

    const cleanPrescriptions = Array.isArray(prescriptions)
      ? prescriptions
          .filter((p) => p.medicine && p.medicine.trim())
          .map((p) => ({
            medicine: toUpperTrim(p.medicine),
            qty: p.qty !== undefined && p.qty !== null ? toUpperTrim(p.qty) : '',
            morning: p.morning !== undefined ? toUpperTrim(p.morning) : '',
            noon: p.noon !== undefined ? toUpperTrim(p.noon) : '',
            evening: p.evening !== undefined ? toUpperTrim(p.evening) : '',
            night: p.night !== undefined ? toUpperTrim(p.night) : '',
            timing: p.timing ? toUpperTrim(p.timing) : '',
            sosInstruction: p.sosInstruction ? toUpperTrim(p.sosInstruction) : '',
          }))
      : [];

    const [patDocForRef, famDocForRef, docDocForRef] = await Promise.all([
      Patient.findOne({ patientId: finalPatientId.trim() }).select('_id familyRef').lean(),
      finalFamilyId && finalFamilyId.trim()
        ? Family.findOne({ familyId: finalFamilyId.trim() }).select('_id').lean()
        : Promise.resolve(null),
      Doctor.findOne().select('_id').lean(),
    ]);
    const resolvedPatRef = patDocForRef?._id || null;
    const resolvedFamRef = famDocForRef?._id || patDocForRef?.familyRef || null;

    // Optional: Save or link attached Lab Report if present
    let savedLabReport = null;
    if (labReport && typeof labReport === 'object' && Object.keys(labReport).length > 0) {
      try {
        const { _id: _ignoreId, __v: _ignoreV, createdAt: _ignoreC, updatedAt: _ignoreU, reportId: _ignoreRepId, visitId: _ignoreVisitId, ...cleanLabPayload } = labReport;
        const summary = cleanLabPayload.summary || generateLabSummary(cleanLabPayload);
        if (labReport._id && mongoose.isValidObjectId(labReport._id)) {
          savedLabReport = await LabReport.findByIdAndUpdate(
            labReport._id,
            {
              $set: {
                ...cleanLabPayload,
                patientId: finalPatientId.trim(),
                patientRef: resolvedPatRef,
                familyRef: resolvedFamRef,
                doctorRef: docDocForRef?._id || null,
                summary,
              },
            },
            { new: true }
          );
        } else {
          const reportId = await getNextReportId();
          savedLabReport = await LabReport.findOneAndUpdate(
            { reportId },
            {
              $set: {
                ...cleanLabPayload,
              reportId,
              patientId: finalPatientId.trim(),
              patientRef: resolvedPatRef,
              familyRef: resolvedFamRef,
              doctorRef: docDocForRef?._id || null,
              summary,
              },
            },
            { upsert: true, new: true }
          );
        }
      } catch (err) {
        console.error('Error auto-creating LabReport in recordVisit:', err.message);
      }
    }

    const visit = await Visit.create({
      patientId: finalPatientId.trim(),
      patientRef: resolvedPatRef,
      familyRef: resolvedFamRef,
      visitDate: visitDate || new Date().toISOString().split('T')[0],
      bp: bp ? toUpperTrim(bp) : '',
      sugar: toUpperTrim(sugar),
      other: toUpperTrim(other),
      reference: toUpperTrim(reference),
      investigationList: cleanInvList,
      complaintList: cleanCompList,
      treatments: cleanTreatments,
      prescriptions: cleanPrescriptions,
      dietary: toUpperTrim(dietary),
      ipdDetails: cleanIpdList,
      charge: numCharge,
      received: numReceived,
      due: numDue,
      labReportId: savedLabReport ? savedLabReport._id : null,
      ...createdTimestampFields,
    });

    if (savedLabReport) {
      savedLabReport.visitId = visit._id;
      await savedLabReport.save();
    }

    // Sync patient demographic updates (dob, age, ageRecordedAt, phone, area, allergies)
    const patUpdates = {};
    if (req.body.phone !== undefined) patUpdates.phone = req.body.phone;
    if (req.body.age !== undefined) patUpdates.age = req.body.age;
    if (req.body.gender !== undefined) patUpdates.gender = req.body.gender;
    if (req.body.dob !== undefined) patUpdates.dob = req.body.dob;
    if (req.body.ageManuallyEdited) {
      patUpdates.ageRecordedAt = req.body.ageRecordedAt ? new Date(req.body.ageRecordedAt) : new Date();
    } else if (req.body.ageRecordedAt) {
      patUpdates.ageRecordedAt = req.body.ageRecordedAt;
    }
    if (req.body.houseNo !== undefined) patUpdates.houseNo = req.body.houseNo;
    if (req.body.area !== undefined) patUpdates.area = req.body.area;
    if (Array.isArray(allergies)) patUpdates.allergies = allergies;

    // Recalculate dues & deposits + update patient in ONE atomic parallel aggregation
    const { patientDue, patientDeposit, famDue, famDeposit } = await recalculateDues(finalPatientId, finalFamilyId, patUpdates);

    // Auto-save individual terms to Master Data in parallel before returning
    await dispatchAutoSaveMasterData(complaint, investigation, cleanPrescriptions, cleanTreatments, ipdDetails, dietary, req.body, allergies);

    return res.status(201).json({
      success: true,
      message: 'Visit and clinical case recorded successfully',
      visit,
      totalDue: patientDue,
      deposit: patientDeposit,
      familyDue: famDue,
      familyDeposit: famDeposit,
    });
  } catch (error) {
    console.error('Error recording visit:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to record visit',
      error: error.message,
    });
  }
};

// @desc    Get all visits for a patient
// @route   GET /api/visits
// @access  Private
export const getPatientVisits = async (req, res) => {
  try {
    const { patientId, patientIds, familyId, limit } = req.query;
    const query = {};

    if (patientIds) {
      const idList = Array.isArray(patientIds)
        ? patientIds
        : String(patientIds).split(',').map((id) => id.trim()).filter(Boolean);
      query.patientId = { $in: idList };
    } else if (patientId) {
      query.patientId = patientId.trim();
    }
    if (familyId) {
      const famDoc = await Family.findOne({ familyId: familyId.trim() }).select('_id').lean();
      if (famDoc?._id) query.familyRef = famDoc._id;
    }

    let queryBuilder = Visit.find(query)
      .populate('patientRef', 'patientId name allergies totalDue')
      .populate('familyRef', 'familyId headName')
      .sort({ visitDate: -1, createdAt: -1 });
    if (limit) {
      queryBuilder = queryBuilder.limit(parseInt(limit, 10));
    }
    const rawVisits = await queryBuilder.lean();

    // Attach LabReports by labReportId / visitId so Visit doesn't duplicate embedded labReport in DB
    const repIds = rawVisits.map((v) => v.labReportId).filter(Boolean);
    const vIds = rawVisits.map((v) => v._id).filter(Boolean);
    const labOr = [];
    if (repIds.length > 0) labOr.push({ _id: { $in: repIds } });
    if (vIds.length > 0) labOr.push({ visitId: { $in: vIds } });
    const labMap = {};
    if (labOr.length > 0) {
      const foundLabs = await LabReport.find({ $or: labOr }).lean();
      foundLabs.forEach((r) => {
        if (r._id) labMap[String(r._id)] = r;
        if (r.visitId) labMap[String(r.visitId)] = r;
      });
    }

    // Return all visits of this patient sorted by updatedAt/createdAt descending
    const uniqueVisits = [];
    const seenIds = new Set();
    for (const v of rawVisits) {
      const idKey = String(v._id);
      if (seenIds.has(idKey)) continue;
      seenIds.add(idKey);
      const patObj = v.patientRef && typeof v.patientRef === 'object' ? v.patientRef : null;
      const famObj = v.familyRef && typeof v.familyRef === 'object' ? v.familyRef : null;
      uniqueVisits.push({
        ...v,
        patientRef: patObj ? patObj._id : v.patientRef || null,
        familyRef: famObj ? famObj._id : v.familyRef || null,
        patientName: patObj?.name || 'Patient',
        familyId: famObj?.familyId || '',
        complaint: (v.complaintList || []).filter(Boolean).join(', '),
        investigation: (v.investigationList || [])
          .map((i) => (typeof i === 'string' ? i : i?.reportType || ''))
          .filter(Boolean)
          .join(', '),
        labReport: (v.labReportId ? labMap[String(v.labReportId)] : null) || labMap[idKey] || null,
      });
    }

    return res.status(200).json({
      success: true,
      count: uniqueVisits.length,
      data: uniqueVisits,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve visits',
      error: error.message,
    });
  }
};

// @desc    Update a visit record
// @route   PUT /api/visits/:id
// @access  Private
export const updateVisit = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      visitDate,
      bp,
      sugar,
      other,
      reference,
      investigation,
      investigationList,
      complaint,
      complaintList,
      treatments,
      prescriptions,
      dietary,
      ipdDetails,
      allergies,
      charge,
      received,
      labReport,
      createdAt: rawCreatedAt,
    } = req.body;
    const offlineCreatedAt = parseClientTimestamp(rawCreatedAt);
    const createdTimestampFields = offlineCreatedAt
      ? { createdAt: offlineCreatedAt, updatedAt: offlineCreatedAt }
      : {};

    const visit = await Visit.findById(id);
    if (!visit) {
      return res.status(404).json({
        success: false,
        message: 'Visit not found',
      });
    }

    const numCharge = Math.max(0, Number(charge) || 0);
    const numReceived = Math.max(0, Number(received) || 0);
    const numDue = Math.max(0, numCharge - numReceived);

    const cleanTreatments = Array.isArray(treatments)
      ? treatments
          .filter((t) => t.item && t.item.trim())
          .map((t) => ({
            ...t,
            item: toUpperTrim(t.item),
            qty: toUpperTrim(t.qty || '1'),
            morning: toUpperTrim(t.morning || '1'),
            noon: toUpperTrim(t.noon || '0'),
            evening: toUpperTrim(t.evening || '1'),
          }))
      : [];

    const cleanPrescriptions = Array.isArray(prescriptions)
      ? prescriptions
          .filter((p) => p.medicine && p.medicine.trim())
          .map((p) => ({
            medicine: toUpperTrim(p.medicine),
            qty: p.qty !== undefined && p.qty !== null ? toUpperTrim(p.qty) : '',
            morning: p.morning !== undefined ? toUpperTrim(p.morning) : '',
            noon: p.noon !== undefined ? toUpperTrim(p.noon) : '',
            evening: p.evening !== undefined ? toUpperTrim(p.evening) : '',
            night: p.night !== undefined ? toUpperTrim(p.night) : '',
            timing: p.timing ? toUpperTrim(p.timing) : '',
            sosInstruction: p.sosInstruction ? toUpperTrim(p.sosInstruction) : '',
          }))
      : [];

    // Format clean investigation list and summary string
    const cleanInvList = Array.isArray(investigationList) && investigationList.length > 0
      ? investigationList
          .filter((i) => i && (i.reportType || typeof i === 'string'))
          .map((i) => ({
            id: String(i.id || Date.now() + '-' + Math.random()),
            reportType: String(i.reportType || i).trim().toUpperCase(),
            labName: String(i.labName || '').trim().toUpperCase(),
          }))
      : (investigation && typeof investigation === 'string'
          ? investigation.split(',').map((s, idx) => ({ id: `${Date.now()}-${idx}`, reportType: s.trim().toUpperCase(), labName: '' })).filter((i) => i.reportType)
          : (visit.investigationList || []));

    const cleanInvString = investigation && investigation.trim()
      ? investigation.trim().toUpperCase()
      : (cleanInvList.length > 0 ? cleanInvList.map((i) => i.reportType).join(', ') : visit.investigation);

    // Format clean complaint list and summary string
    const cleanCompList = Array.isArray(complaintList) && complaintList.length > 0
      ? complaintList.map((c) => String(c).trim().toUpperCase()).filter(Boolean)
      : (complaint && typeof complaint === 'string'
          ? complaint.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean)
          : (visit.complaintList || []));

    const cleanCompString = complaint && complaint.trim()
      ? complaint.trim().toUpperCase()
      : (cleanCompList.length > 0 ? cleanCompList.join(', ') : visit.complaint);

    // Format clean IPD details
    const cleanIpdList = ipdDetails !== undefined
      ? toUpperArray(ipdDetails)
      : (visit.ipdDetails || []);

    visit.visitDate = visitDate || visit.visitDate;
    visit.bp = bp !== undefined ? toUpperTrim(bp) : visit.bp;
    visit.sugar = sugar !== undefined ? toUpperTrim(sugar) : visit.sugar;
    visit.other = other !== undefined ? toUpperTrim(other) : visit.other;
    visit.reference = reference !== undefined ? toUpperTrim(reference) : visit.reference;
    visit.investigationList = cleanInvList;
    visit.markModified('investigationList');
    visit.complaintList = cleanCompList;
    visit.markModified('complaintList');
    visit.treatments = cleanTreatments;
    visit.markModified('treatments');
    visit.prescriptions = cleanPrescriptions;
    visit.markModified('prescriptions');
    if (dietary !== undefined) visit.dietary = toUpperTrim(dietary);
    visit.ipdDetails = cleanIpdList;
    visit.markModified('ipdDetails');
    visit.charge = numCharge;
    visit.received = numReceived;
    visit.due = numDue;

    if (labReport !== undefined) {
      if (labReport && typeof labReport === 'object' && Object.keys(labReport).length > 0) {
        const { _id: _ignoreId, __v: _ignoreV, createdAt: _ignoreC, updatedAt: _ignoreU, reportId: _ignoreRepId, visitId: _ignoreVisitId, ...cleanLabPayload } = labReport;
        const summary = cleanLabPayload.summary || generateLabSummary(cleanLabPayload);
        if (visit.labReportId) {
          const updatedRep = await LabReport.findByIdAndUpdate(
            visit.labReportId,
            {
              $set: {
                ...cleanLabPayload,
                visitId: visit._id,
                summary,
              },
            },
            { new: true }
          );
          if (!updatedRep) {
            visit.labReportId = null;
          }
        }
        if (!visit.labReportId) {
          try {
            const reportId = await getNextReportId();
            const docDoc = await Doctor.findOne().select('_id').lean();
            const newRep = await LabReport.create({
              ...cleanLabPayload,
              reportId,
              patientId: visit.patientId,
              patientRef: visit.patientRef || null,
              familyRef: visit.familyRef || null,
              doctorRef: docDoc?._id || null,
              visitId: visit._id,
              summary,
            });
            visit.labReportId = newRep._id;
          } catch (err) {
            console.error('Error creating LabReport in updateVisit:', err.message);
          }
        }
      } else if (labReport === null) {
        if (visit.labReportId) {
          await LabReport.findByIdAndDelete(visit.labReportId);
          visit.labReportId = null;
        }
      }
    }

    const offlineEditedAt = parseClientTimestamp(req.body.editedAt);
    const offlineUpdatedAt = parseClientTimestamp(req.body.updatedAt) || offlineEditedAt;
    visit.isEdited = true;
    visit.editedAt = offlineEditedAt || new Date();
    visit.updatedAt = offlineUpdatedAt || new Date();
    await visit.save(offlineEditedAt ? { timestamps: false } : undefined);

    // Sync patient demographic updates (dob, age, ageRecordedAt, phone, area, allergies)
    const patUpdates = {};
    if (req.body.phone !== undefined) patUpdates.phone = req.body.phone;
    if (req.body.age !== undefined) patUpdates.age = req.body.age;
    if (req.body.gender !== undefined) patUpdates.gender = req.body.gender;
    if (req.body.dob !== undefined) patUpdates.dob = req.body.dob;
    if (req.body.ageManuallyEdited) {
      patUpdates.ageRecordedAt = req.body.ageRecordedAt ? new Date(req.body.ageRecordedAt) : new Date();
    } else if (req.body.ageRecordedAt) {
      patUpdates.ageRecordedAt = req.body.ageRecordedAt;
    }
    if (req.body.houseNo !== undefined) patUpdates.houseNo = req.body.houseNo;
    if (req.body.area !== undefined) patUpdates.area = req.body.area;
    if (Array.isArray(allergies)) patUpdates.allergies = allergies;

    // Resolve patient's familyId via Patient/Family ref for due recalculation
    const patForDue = await Patient.findOne({ patientId: visit.patientId }).select('familyId').lean();
    const { patientDue, patientDeposit, famDue, famDeposit } = await recalculateDues(visit.patientId, patForDue?.familyId || '', patUpdates);

    // Auto-save individual terms to Master Data in parallel before returning
    await dispatchAutoSaveMasterData(complaint, investigation, cleanPrescriptions, cleanTreatments, ipdDetails, dietary, req.body, allergies);

    return res.status(200).json({
      success: true,
      message: 'Visit updated successfully',
      visit,
      totalDue: patientDue,
      deposit: patientDeposit,
      familyDue: famDue,
      familyDeposit: famDeposit,
    });
  } catch (error) {
    console.error('Error updating visit:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update visit',
      error: error.message,
    });
  }
};

// Shared helper to delete a visit, its attached LabReport, and recalculate dues
export const performVisitDeletion = async (visitId) => {
  const visit = await Visit.findById(visitId);
  if (!visit) {
    return null;
  }

  if (visit.labReportId) {
    try {
      await LabReport.findByIdAndDelete(visit.labReportId);
    } catch (err) {
      console.warn('Error deleting attached LabReport on visit deletion:', err.message);
    }
  }

  await Visit.findByIdAndDelete(visitId);
  let resolvedFamilyId = '';
  if (visit.familyRef) {
    const famDoc = await Family.findById(visit.familyRef).select('familyId').lean();
    resolvedFamilyId = famDoc?.familyId || '';
  }
  if (!resolvedFamilyId && visit.patientId) {
    const patForDue = await Patient.findOne({ patientId: visit.patientId }).select('familyId').lean();
    resolvedFamilyId = patForDue?.familyId || '';
  }
  const { patientDue, patientDeposit, famDue, famDeposit } = await recalculateDues(visit.patientId, resolvedFamilyId);
  return { visit, patientDue, patientDeposit, famDue, famDeposit };
};

// @desc    Delete a visit (Protected by Doctor Password)
// @route   DELETE /api/visits/:id
// @access  Private
export const deleteVisit = async (req, res) => {
  try {
    const { password } = req.body || {};
    if (!password) {
      return res.status(400).json({
        success: false,
        message: 'Doctor password is required to delete a clinical visit record',
      });
    }

    // Verify doctor identity & password
    const doctorId = req.doctor?._id;
    const doctor = doctorId ? await Doctor.findById(doctorId) : await Doctor.findOne();
    if (!doctor) {
      return res.status(401).json({
        success: false,
        message: 'Doctor profile not found or unauthorized',
      });
    }

    const isMatch = await doctor.matchPassword(password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Incorrect doctor password. Deletion denied.',
      });
    }

    const deleted = await performVisitDeletion(req.params.id);
    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Visit record not found',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Visit record deleted successfully',
      totalDue: deleted.patientDue,
      deposit: deleted.patientDeposit,
      familyDue: deleted.famDue,
      familyDeposit: deleted.famDeposit,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to delete visit',
      error: error.message,
    });
  }
};

// @desc    Collect Due payment from patient
// @route   POST /api/visits/collect-due
// @access  Private
export const collectDue = async (req, res) => {
  try {
    const { patientId, amount, paymentMode = 'Cash', notes = '' } = req.body;

    if (!patientId) {
      return res.status(400).json({
        success: false,
        message: 'Patient ID is required',
      });
    }

    const numAmount = Math.max(0, Number(amount) || 0);
    if (numAmount <= 0) {
      return res.status(400).json({
        success: false,
        message: 'A valid collection amount greater than 0 is required',
      });
    }

    const patient = await Patient.findOne({ patientId });
    if (!patient) {
      return res.status(404).json({
        success: false,
        message: 'Patient record not found',
      });
    }

    const offlineCreatedAt = parseClientTimestamp(req.body?.createdAt);
    const visitDate = req.body?.visitDate || (offlineCreatedAt ? offlineCreatedAt.toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
    const modeUpper = (paymentMode || 'Cash').toUpperCase();
    const cleanNotes = notes ? notes.trim() : '';
    const refString = `DUE COLLECTION (${modeUpper})${cleanNotes ? ' - ' + cleanNotes : ''}`;

    const famDoc = patient.familyId
      ? await Family.findOne({ familyId: patient.familyId }).select('_id').lean()
      : null;

    const visit = await Visit.create({
      patientId: patient.patientId,
      patientRef: patient._id,
      familyRef: famDoc?._id || patient.familyRef || null,
      visitDate,
      bp: '',
      sugar: '',
      other: '',
      reference: refString,
      treatments: [],
      prescriptions: [],
      dietary: '',
      ipdDetails: [],
      charge: 0,
      received: numAmount,
      due: -numAmount,
      ...(offlineCreatedAt ? { createdAt: offlineCreatedAt, updatedAt: offlineCreatedAt } : {}),
    });

    // Settle due on unpaid visits (oldest first) without altering received so recalculateDues stays exact
    let remainingToSettle = numAmount;
    const unpaidVisits = await Visit.find({
      patientId: patient.patientId,
      charge: { $gt: 0 },
    }).sort({ visitDate: 1, createdAt: 1 });
    for (const uv of unpaidVisits) {
      if (remainingToSettle <= 0) break;
      const currentVisitDue = Math.max(
        0,
        uv.due !== undefined && uv.due !== null
          ? Number(uv.due)
          : (Number(uv.charge || 0) - Number(uv.received || 0))
      );
      if (currentVisitDue > 0) {
        const deducted = Math.min(remainingToSettle, currentVisitDue);
        uv.due = Math.max(0, currentVisitDue - deducted);
        remainingToSettle -= deducted;
        await uv.save();
      }
    }

    const { patientDue, patientDeposit, famDue, famDeposit } = await recalculateDues(patient.patientId, patient.familyId);

    return res.status(201).json({
      success: true,
      message: `₹${numAmount.toLocaleString('en-IN')} collected successfully`,
      visit,
      totalDue: patientDue,
      deposit: patientDeposit,
      familyDue: famDue,
      familyDeposit: famDeposit,
    });
  } catch (error) {
    console.error('Error collecting due:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to record due collection',
      error: error.message,
    });
  }
};

// @desc    Get recent OPD visits / cases for Recent History view
// @route   GET /api/visits/recent
// @access  Private
export const getRecentVisits = async (req, res) => {
  try {
    const { search = '', period = 'all', date = '', limit = 150, page = 1 } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const pageLimit = Math.min(1000, Math.max(1, parseInt(limit, 10) || 150));
    const skip = (pageNum - 1) * pageLimit;

    const query = {};

    // Date / period filter
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    if (period === 'today') {
      query.visitDate = todayStr;
    } else if (period === 'yesterday') {
      const yDate = new Date();
      yDate.setDate(yDate.getDate() - 1);
      const yStr = `${yDate.getFullYear()}-${pad(yDate.getMonth() + 1)}-${pad(yDate.getDate())}`;
      query.visitDate = yStr;
    } else if (period === 'custom' && date) {
      query.visitDate = date;
    }

    const hasSearch = Boolean(search && search.trim());
    const searchUpper = hasSearch ? search.trim().toUpperCase() : '';
    const firstToken = searchUpper.split(/\s+/).filter(Boolean)[0] || searchUpper;

    // Fast search: resolve matching Patients by name, plus indexed Visit fields
    if (hasSearch) {
      const s = search.trim();
      const tokens = s.split(/\s+/).filter(Boolean);
      const escaped = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');

      const patNameQuery = tokens.length > 1
        ? { $and: tokens.map((t) => ({ name: new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') })) }
        : { name: regex };

      const matchedPats = await Patient.find(patNameQuery).select('_id name').lean();
      matchedPats.sort((a, b) => {
        const aName = (a.name || '').toUpperCase();
        const bName = (b.name || '').toUpperCase();
        const aPos = aName.indexOf(firstToken);
        const bPos = bName.indexOf(firstToken);
        const aIdx = aPos === -1 ? 9999 : aPos;
        const bIdx = bPos === -1 ? 9999 : bPos;
        return aIdx - bIdx || aName.localeCompare(bName);
      });
      const matchedPatIds = matchedPats.slice(0, 300).map((p) => p._id);

      const searchConditions = [
        { patientId: regex },
        { complaintList: regex },
        { reference: regex },
        { 'investigationList.reportType': regex },
        ...(matchedPatIds.length > 0 ? [{ patientRef: { $in: matchedPatIds } }] : []),
      ];

      if (query.$or) {
        // Combine period $or filter and search $or conditions cleanly with $and
        query.$and = [{ $or: query.$or }, { $or: searchConditions }];
        delete query.$or;
      } else {
        query.$or = searchConditions;
      }
    }

    const countPromise = Object.keys(query).length === 0
      ? Visit.estimatedDocumentCount()
      : Visit.countDocuments(query);

    const fetchLimit = hasSearch ? Math.max(pageLimit, 300) : pageLimit;

    const [totalCount, visits] = await Promise.all([
      countPromise,
      Visit.find(query)
        .select('patientId patientRef familyRef visitDate createdAt updatedAt isEdited editedAt complaintList ipdDetails treatments prescriptions bp sugar other reference charge received due investigationList labReportId dietary')
        .populate('familyRef', 'familyId headName')
        .sort({ visitDate: -1, createdAt: -1 })
        .skip(hasSearch ? 0 : skip)
        .limit(fetchLimit)
        .lean(),
    ]);

    // Attach latest patient name, age, dob, phone, allergies & current totalDue
    const patientIds = [...new Set(visits.map((v) => v.patientId).filter(Boolean))];
    const patients = await Patient.find({ patientId: { $in: patientIds } })
      .select('patientId familyId name age dob ageRecordedAt phone allergies totalDue createdAt')
      .lean();
    const patMap = {};
    patients.forEach((p) => {
      patMap[p.patientId] = p;
    });

    // Attach complete lab reports if visit has labReportId or linked LabReport but no embedded parameters
    const visitsNeedingReport = visits.filter(
      (v) => (!v.labReport || Object.keys(v.labReport).length === 0) && (v.labReportId || v._id)
    );
    const labReportMap = {};
    if (visitsNeedingReport.length > 0) {
      const repIds = visitsNeedingReport.map((v) => v.labReportId).filter(Boolean);
      const vIds = visitsNeedingReport.map((v) => v._id).filter(Boolean);
      const orConditions = [];
      if (repIds.length > 0) orConditions.push({ _id: { $in: repIds } });
      if (vIds.length > 0) orConditions.push({ visitId: { $in: vIds } });

      if (orConditions.length > 0) {
        const foundReports = await LabReport.find({ $or: orConditions }).lean();
        foundReports.forEach((r) => {
          if (r.reportId) labReportMap[r.reportId] = r;
          if (r._id) labReportMap[String(r._id)] = r;
          if (r.visitId) labReportMap[String(r.visitId)] = r;
        });
      }
    }

    const enriched = visits.map((v) => {
      const pat = patMap[v.patientId];
      const famObj = v.familyRef && typeof v.familyRef === 'object' ? v.familyRef : null;
      const combinedAllergies = (pat?.allergies && pat.allergies.length > 0)
        ? pat.allergies
        : [];

      const attachedReport = (v.labReportId ? labReportMap[v.labReportId] : null) || labReportMap[String(v._id)] || null;
      const derivedComplaint = (v.complaintList || []).filter(Boolean).join(', ');
      const derivedInvestigation = (v.investigationList || [])
        .map((i) => (typeof i === 'string' ? i : i?.reportType || ''))
        .filter(Boolean)
        .join(', ');

      return {
        ...v,
        familyRef: famObj ? famObj._id : v.familyRef || null,
        patientName: pat?.name || 'Patient',
        age: pat?.age || '',
        dob: pat?.dob || '',
        ageRecordedAt: pat?.ageRecordedAt || pat?.createdAt || null,
        phone: pat?.phone || '',
        familyId: famObj?.familyId || pat?.familyId || '',
        complaint: derivedComplaint,
        investigation: derivedInvestigation,
        labReport: attachedReport,
        allergies: combinedAllergies,
        patientTotalDue: pat !== undefined ? Number(pat.totalDue || 0) : null,
      };
    });

    // Return all case entries so all patient visits are shown in Recent History
    let uniqueVisits = [];
    const seenIds = new Set();
    for (const v of enriched) {
      const idKey = String(v._id);
      if (seenIds.has(idKey)) continue;
      seenIds.add(idKey);
      uniqueVisits.push(v);
    }

    if (hasSearch && searchUpper) {
      const latestByPatient = new Map();
      for (const v of uniqueVisits) {
        const pKey = String(v.patientId || v.patientName || '');
        const dStr = String(v.visitDate || '').slice(0, 10);
        const tMs = new Date(v.createdAt || v.updatedAt || 0).getTime();
        const prev = latestByPatient.get(pKey);
        if (!prev || dStr > prev.dStr || (dStr === prev.dStr && tMs > prev.tMs)) {
          latestByPatient.set(pKey, { dStr, tMs });
        }
      }

      uniqueVisits.sort((a, b) => {
        const aName = (a.patientName || '').toUpperCase();
        const bName = (b.patientName || '').toUpperCase();
        const aExact = aName === searchUpper;
        const bExact = bName === searchUpper;
        if (aExact && !bExact) return -1;
        if (!aExact && bExact) return 1;

        const aPos = aName.indexOf(firstToken);
        const bPos = bName.indexOf(firstToken);
        const aIdx = aPos === -1 ? 9999 : aPos;
        const bIdx = bPos === -1 ? 9999 : bPos;
        if (aIdx !== bIdx) return aIdx - bIdx;

        const aKey = String(a.patientId || a.patientName || '');
        const bKey = String(b.patientId || b.patientName || '');
        if (aKey !== bKey) {
          const aLat = latestByPatient.get(aKey) || { dStr: '', tMs: 0 };
          const bLat = latestByPatient.get(bKey) || { dStr: '', tMs: 0 };
          if (bLat.dStr !== aLat.dStr) return bLat.dStr.localeCompare(aLat.dStr);
          if (bLat.tMs !== aLat.tMs) return bLat.tMs - aLat.tMs;
          if (aName !== bName) return aName.localeCompare(bName);
          return aKey.localeCompare(bKey);
        }

        const aDate = String(a.visitDate || '').slice(0, 10);
        const bDate = String(b.visitDate || '').slice(0, 10);
        if (bDate !== aDate) return bDate.localeCompare(aDate);
        return new Date(b.createdAt || b.updatedAt || 0).getTime() - new Date(a.createdAt || a.updatedAt || 0).getTime();
      });
      uniqueVisits = uniqueVisits.slice(skip, skip + pageLimit);
    }

    return res.status(200).json({
      success: true,
      count: uniqueVisits.length,
      totalCount,
      page: pageNum,
      hasMore: skip + uniqueVisits.length < totalCount,
      visits: uniqueVisits,
    });
  } catch (error) {
    console.error('Error fetching recent visits:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to fetch recent visits',
      error: error.message,
    });
  }
};


