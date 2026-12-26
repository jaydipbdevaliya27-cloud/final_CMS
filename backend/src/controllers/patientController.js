import mongoose from 'mongoose';
import Patient from '../models/Patient.js';
import Family from '../models/Family.js';
import Visit from '../models/Visit.js';
import LabReport from '../models/LabReport.js';
import Certificate from '../models/Certificate.js';
import { autoSaveMasterItem } from './masterDataController.js';
import { toUpperTrim, toUpperArray, parseClientTimestamp } from '../utils/textUtils.js';
import { getNextFamilyIdValue } from './familyController.js';
import {
  escapeRegex,
  isExplicitFamQuery,
  isExplicitPidQuery,
  buildFamilyIdCandidates,
  buildPatientIdCandidates,
} from '../utils/searchHelpers.js';

// @desc    Add a new Patient Member under an existing Family Head
// @route   POST /api/patients
// @access  Private
export const addPatientMember = async (req, res) => {
  try {
    const {
      familyId,
      name,
      relation,
      age,
      dob,
      ageRecordedAt,
      bloodGroup,
      allergies,
      area,
      houseNo,
      phone,
      gender,
    } = req.body;

    if (!name || !name.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Member full name is required.',
      });
    }

    const offlineCreatedAt = parseClientTimestamp(req.body.createdAt);
    const createdTimestampFields = offlineCreatedAt
      ? { createdAt: offlineCreatedAt, updatedAt: offlineCreatedAt }
      : {};

    // Normalize allergies
    const patientAllergies = toUpperArray(allergies);

    // Individual / Unlinked patient registration (no Family Head yet)
    if (!familyId || !familyId.trim() || familyId.trim() === 'UNLINKED') {
      const normalizedName = toUpperTrim(name);
      if (!req.body.forceCreate) {
        const existingInd = await Patient.findOne({
          familyId: '',
          name: new RegExp(`^${escapeRegex(normalizedName)}$`, 'i'),
        }).lean();
        if (existingInd) {
          return res.status(409).json({
            success: false,
            message: `Patient "${existingInd.name}" (${existingInd.patientId}) already exists.`,
            existingPatient: existingInd,
          });
        }
      }

      const existingIndCount = await Patient.countDocuments({ patientId: { $regex: /^P-IND-/ } });
      let nextSeq = existingIndCount + 1;
      let patientId = `P-IND-${nextSeq}`;
      while (await Patient.exists({ patientId })) {
        nextSeq += 1;
        patientId = `P-IND-${nextSeq}`;
      }

      const newPatient = await Patient.create({
        patientId,
        familyId: '',
        name: toUpperTrim(name),
        relation: 'INDIVIDUAL',
        age: toUpperTrim(age),
        dob: dob ? String(dob).trim() : '',
        ageRecordedAt: ageRecordedAt ? new Date(ageRecordedAt) : (age ? new Date() : null),
        gender: gender ? String(gender).trim() : '',
        bloodGroup: toUpperTrim(bloodGroup),
        allergies: patientAllergies,
        area: toUpperTrim(area),
        houseNo: toUpperTrim(houseNo),
        phone: phone ? phone.trim() : '',
        isHead: false,
        registrationDoneBy: 'Individual Patient',
        ...createdTimestampFields,
      });

      if (newPatient.area) await autoSaveMasterItem('area', newPatient.area);
      if (patientAllergies.length > 0) {
        for (const al of patientAllergies) {
          await autoSaveMasterItem('allergy', al);
        }
      }

      return res.status(201).json({
        success: true,
        message: `Patient "${newPatient.name}" registered without a Family Head`,
        patient: newPatient,
        family: null,
      });
    }

    // Verify family head exists in MongoDB
    const family = await Family.findOne({ familyId: familyId.trim() });
    if (!family) {
      return res.status(404).json({
        success: false,
        message: `Family with ID FAM-${familyId} does not exist. Please register the family head first.`,
      });
    }

    const normalizedName = toUpperTrim(name);
    if (!req.body.forceCreate) {
      const existingMember = await Patient.findOne({
        familyId: familyId.trim(),
        name: new RegExp(`^${escapeRegex(normalizedName)}$`, 'i'),
      }).lean();
      if (existingMember) {
        return res.status(409).json({
          success: false,
          message: `Member "${existingMember.name}" (${existingMember.patientId}) already exists in Family FAM-${family.familyId}.`,
          existingPatient: existingMember,
        });
      }
    }

    // Determine sequence number for this family with collision-safe check
    const existingCount = await Patient.countDocuments({ familyId: familyId.trim() });
    let nextSeq = existingCount + 1;
    let patientId = `P-${familyId.trim()}-${nextSeq}`;
    while (await Patient.exists({ patientId })) {
      nextSeq += 1;
      patientId = `P-${familyId.trim()}-${nextSeq}`;
    }

    // Create Patient record in MongoDB
    const newPatient = await Patient.create({
      patientId,
      familyId: familyId.trim(),
      familyRef: family._id,
      name: toUpperTrim(name),
      relation: relation ? toUpperTrim(relation) : 'MEMBER',
      age: toUpperTrim(age),
      dob: dob ? String(dob).trim() : '',
      ageRecordedAt: ageRecordedAt ? new Date(ageRecordedAt) : (age ? new Date() : null),
      gender: gender ? String(gender).trim() : '',
      bloodGroup: toUpperTrim(bloodGroup),
      allergies: patientAllergies,
      area: area ? toUpperTrim(area) : toUpperTrim(family.area),
      houseNo: houseNo ? toUpperTrim(houseNo) : toUpperTrim(family.houseNo),
      phone: phone ? phone.trim() : family.phone || '',
      isHead: false,
      registrationDoneBy: 'Family Member',
      ...createdTimestampFields,
    });

    // Increment family member counter
    family.membersCount = nextSeq;
    await family.save();

    // Auto-save any new area or allergies to Master Data
    if (newPatient.area) await autoSaveMasterItem('area', newPatient.area);
    if (patientAllergies.length > 0) {
      for (const al of patientAllergies) {
        await autoSaveMasterItem('allergy', al);
      }
    }

    return res.status(201).json({
      success: true,
      message: `Member "${newPatient.name}" added successfully to Family FAM-${family.familyId}`,
      patient: newPatient,
      family,
    });
  } catch (error) {
    console.error('Error adding patient member:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to add patient member',
      error: error.message,
    });
  }
};

// @desc    Get all patients with search & familyId filter
// @route   GET /api/patients
// @access  Private
export const getPatients = async (req, res) => {
  try {
    const { familyId, search, limit: reqLimit } = req.query;
    const query = {};

    if (familyId) {
      query.familyId = familyId.trim();
    }

    let isNameSearch = false;
    let searchUpper = '';

    if (search && search.trim()) {
      const rawSearch = search.trim();
      searchUpper = rawSearch.toUpperCase();
      const tokens = rawSearch.split(/\s+/).filter(Boolean);

      const isFamExplicit = isExplicitFamQuery(rawSearch);
      const isPidExplicit = isExplicitPidQuery(rawSearch);
      const isDigitsOnly = /^\d+$/.test(rawSearch);

      if (isFamExplicit) {
        const candidateFamIds = buildFamilyIdCandidates(rawSearch);
        if (candidateFamIds.length > 0) {
          query.familyId = { $in: candidateFamIds };
        }
      } else if (isDigitsOnly) {
        const { candidates: pidCandidates } = buildPatientIdCandidates(rawSearch);
        const candidateFamIds = rawSearch.length <= 6 ? buildFamilyIdCandidates(rawSearch) : [];
        query.$or = [
          { phone: new RegExp(escapeRegex(rawSearch), 'i') },
          { patientId: new RegExp(escapeRegex(rawSearch), 'i') },
          ...(pidCandidates.length > 0 ? [{ patientId: { $in: pidCandidates } }] : []),
          ...(candidateFamIds.length > 0 ? [{ familyId: { $in: candidateFamIds } }] : []),
        ];
      } else if (isPidExplicit) {
        const { stripped: pidStripped, candidates: pidCandidates } = buildPatientIdCandidates(rawSearch);
        query.$or = [
          { patientId: new RegExp(escapeRegex(rawSearch), 'i') },
          ...(pidCandidates.length > 0 ? [{ patientId: { $in: pidCandidates } }] : []),
          ...(pidStripped ? [{ patientId: new RegExp(escapeRegex(pidStripped), 'i') }] : []),
        ];
      } else {
        // Patient Name Search: MUST search ONLY by patient's own name, NEVER other family members or headName!
        isNameSearch = true;
        if (tokens.length === 1) {
          query.name = new RegExp(escapeRegex(tokens[0]), 'i');
        } else {
          // Multi-word search: patient name must match all entered words
          query.$and = tokens.map((t) => ({
            name: new RegExp(escapeRegex(t), 'i'),
          }));
        }
      }
    }

    // Fast selective limits: up to 50,000 for RAM/IndexedDB preloading, 50 for live network search
    const maxLimit = reqLimit ? parseInt(reqLimit, 10) : (search && search.trim() ? 50 : 50000);
    const fetchLimit = isNameSearch ? Math.max(maxLimit, 300) : maxLimit;

    let patients = await Patient.find(query)
      .select('patientId familyId name age dob ageRecordedAt houseNo gender bloodGroup allergies area phone relation isHead totalDue deposit createdAt updatedAt')
      .limit(fetchLimit)
      .lean();

    // When searching by patient name, sort left-to-right by match position (0 -> 1 -> 2 ...)
    if (isNameSearch && searchUpper) {
      const firstToken = searchUpper.split(/\s+/).filter(Boolean)[0] || searchUpper;
      patients.sort((a, b) => {
        const aName = (a.name || '').toUpperCase();
        const bName = (b.name || '').toUpperCase();

        // 1. Exact full name match
        const aExact = aName === searchUpper;
        const bExact = bName === searchUpper;
        if (aExact && !bExact) return -1;
        if (!aExact && bExact) return 1;

        // 2. Left-to-right match position
        const aPos = aName.indexOf(firstToken);
        const bPos = bName.indexOf(firstToken);
        const aIdx = aPos === -1 ? 9999 : aPos;
        const bIdx = bPos === -1 ? 9999 : bPos;
        if (aIdx !== bIdx) return aIdx - bIdx;

        // 3. Alphabetical tie-breaker
        return aName.localeCompare(bName);
      });
      patients = patients.slice(0, maxLimit);
    } else {
      patients.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }

    // Enrich with family info (headName, familyDue, area, etc.)
    const familyIds = [...new Set(patients.map((p) => p.familyId).filter(Boolean))];
    const families = await Family.find({ familyId: { $in: familyIds } })
      .select('familyId headName area phone familyDue familyDeposit')
      .lean();
    const familyMap = {};
    families.forEach((f) => {
      familyMap[f.familyId] = f;
    });

    // Enrich with the last 2 to 3 case records for each matching patient (targeted search only)
    const patientIds = [...new Set(patients.map((p) => p.patientId).filter(Boolean))];
    const visitsByPatient = {};
    if (search && search.trim() && patientIds.length > 0 && patientIds.length <= 50) {
      const recentVisits = await Visit.find({ patientId: { $in: patientIds } })
        .select('patientId visitDate complaintList treatments prescriptions investigationList ipdDetails dietary labReportId bp sugar other charge received due createdAt updatedAt isEdited editedAt')
        .populate('labReportId', 'summary values findings labName')
        .sort({ visitDate: -1, updatedAt: -1, createdAt: -1 })
        .limit(150)
        .lean();

      recentVisits.forEach((v) => {
        if (!visitsByPatient[v.patientId]) {
          visitsByPatient[v.patientId] = [];
        }

        // Show up to 3 most recent visits for this patient
        if (visitsByPatient[v.patientId].length < 3) {
          const ipdList = Array.isArray(v.ipdDetails)
            ? v.ipdDetails.map((i) => (typeof i === 'string' ? i.trim() : (i?.item || '').trim())).filter(Boolean)
            : (typeof v.ipdDetails === 'string' && v.ipdDetails.trim() ? v.ipdDetails.split(',').map((s) => s.trim()).filter(Boolean) : []);

          const derivedComplaint = Array.isArray(v.complaintList) && v.complaintList.length > 0
            ? v.complaintList.filter(Boolean).join(', ')
            : (v.complaint || '');

          const derivedInvestigation = Array.isArray(v.investigationList) && v.investigationList.length > 0
            ? v.investigationList
                .map((i) => (typeof i === 'string' ? i : `${i?.reportType || ''}${i?.labName ? ` (${i.labName})` : ''}`.trim()))
                .filter(Boolean)
                .join(', ')
            : (v.investigation || '');

          const lr = v.labReportId && typeof v.labReportId === 'object' ? v.labReportId : null;
          let labSummary = lr?.summary || '';
          if (!labSummary && lr) {
            const parts = [];
            if (lr.values && typeof lr.values === 'object') {
              Object.entries(lr.values).forEach(([k, val]) => {
                if (val !== undefined && val !== null && String(val).trim()) {
                  parts.push(`${k.toUpperCase()}: ${val}`);
                }
              });
            }
            if (lr.findings && typeof lr.findings === 'object') {
              Object.entries(lr.findings).forEach(([k, val]) => {
                if (val !== undefined && val !== null && String(val).trim()) {
                  parts.push(`${k.toUpperCase()}: ${val}`);
                }
              });
            }
            labSummary = parts.join(', ');
          }

          visitsByPatient[v.patientId].push({
            _id: v._id,
            visitDate: v.visitDate,
            complaint: derivedComplaint,
            complaintList: v.complaintList || [],
            treatments: v.treatments || [],
            prescriptions: v.prescriptions || [],
            investigation: derivedInvestigation,
            investigationList: v.investigationList || [],
            ipdDetails: ipdList,
            dietary: v.dietary || '',
            labReport: lr || null,
            labReportSummary: labSummary,
            bp: v.bp || '',
            sugar: v.sugar || '',
            other: v.other || '',
            charge: v.charge || 0,
            received: v.received || 0,
            due: v.due || 0,
            createdAt: v.createdAt,
            updatedAt: v.updatedAt,
            isEdited: Boolean(v.isEdited || (v.updatedAt && v.createdAt && new Date(v.updatedAt).getTime() - new Date(v.createdAt).getTime() > 2000)),
            editedAt: v.editedAt || v.updatedAt,
          });
        }
      });
    }

    const enriched = patients.map((p) => ({
      ...p,
      family: familyMap[p.familyId] || null,
      recentVisits: visitsByPatient[p.patientId] || [],
    }));

    return res.status(200).json({
      success: true,
      count: enriched.length,
      data: enriched,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve patients',
      error: error.message,
    });
  }
};

// @desc    Get single patient by ID with family info
// @route   GET /api/patients/:id
// @access  Private
export const getPatientById = async (req, res) => {
  try {
    const { id } = req.params;
    let patient = null;

    if (mongoose.isValidObjectId(id)) {
      patient = await Patient.findById(id);
    }
    if (!patient) {
      patient = await Patient.findOne({ patientId: id });
    }

    if (!patient) {
      return res.status(404).json({
        success: false,
        message: 'Patient not found',
      });
    }

    const family = await Family.findOne({ familyId: patient.familyId });

    return res.status(200).json({
      success: true,
      patient: {
        ...patient.toObject(),
        family,
      },
      family,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve patient',
      error: error.message,
    });
  }
};

// @desc    Update Patient record
// @route   PUT /api/patients/:id
// @access  Private
export const updatePatient = async (req, res) => {
  try {
    const { id } = req.params;
    const updateData = { ...req.body };

    let patient = null;
    if (mongoose.isValidObjectId(id)) {
      patient = await Patient.findById(id);
    }
    if (!patient) {
      patient = await Patient.findOne({ patientId: id });
    }

    if (!patient) {
      return res.status(404).json({
        success: false,
        message: 'Patient not found',
      });
    }

    // Strip immutable fields
    delete updateData._id;
    delete updateData.patientId;

    // Normalize text fields to UPPERCASE
    if (updateData.name !== undefined) updateData.name = toUpperTrim(updateData.name);
    if (updateData.relation !== undefined) updateData.relation = toUpperTrim(updateData.relation);
    if (updateData.age !== undefined) updateData.age = toUpperTrim(updateData.age);
    if (updateData.bloodGroup !== undefined) updateData.bloodGroup = toUpperTrim(updateData.bloodGroup);
    if (updateData.area !== undefined) updateData.area = toUpperTrim(updateData.area);
    if (updateData.houseNo !== undefined) updateData.houseNo = toUpperTrim(updateData.houseNo);
    if (updateData.allergies !== undefined) {
      updateData.allergies = toUpperArray(updateData.allergies);
    }

    const oldName = patient.name;
    const oldFamilyId = patient.familyId || '';
    const { familyAction, newFamilyHeadName } = updateData;
    delete updateData.familyAction;
    delete updateData.newFamilyHeadName;

    let linkedFamily = null;
    if (familyAction === 'link-existing' && updateData.familyId) {
      const targetFam = await Family.findOne({ familyId: String(updateData.familyId).trim() });
      if (!targetFam) {
        return res.status(404).json({
          success: false,
          message: `Family FAM-${updateData.familyId} not found`,
        });
      }
      updateData.familyId = targetFam.familyId;
      updateData.familyRef = targetFam._id;
      updateData.isHead = String(targetFam.headPatientId || '') === String(patient._id);
      if (updateData.isHead) {
        updateData.relation = 'Self';
        updateData.registrationDoneBy = 'Self (Head of Family)';
      } else if (!updateData.relation || String(updateData.relation).toUpperCase() === 'INDIVIDUAL') {
        updateData.relation = 'Member';
        updateData.registrationDoneBy = 'Family Member';
      }
      const headPat = targetFam.headPatientId
        ? await Patient.findById(targetFam.headPatientId).select('phone houseNo area').lean()
        : null;
      if (updateData.phone === undefined) {
        updateData.phone = targetFam.phone || headPat?.phone || patient.phone || '';
      }
      if (updateData.houseNo === undefined) {
        updateData.houseNo = headPat?.houseNo || patient.houseNo || '';
      }
      if (updateData.area === undefined) {
        updateData.area = targetFam.area || headPat?.area || patient.area || '';
      }
      linkedFamily = targetFam;
    } else if (familyAction === 'create-head' && newFamilyHeadName && String(newFamilyHeadName).trim()) {
      const cleanHead = toUpperTrim(newFamilyHeadName);
      const nextFamId = await getNextFamilyIdValue();
      const isSelfHead = cleanHead === toUpperTrim(updateData.name || patient.name);

      if (isSelfHead) {
        const createdFam = await Family.create({
          familyId: nextFamId,
          headName: cleanHead,
          headPatientId: patient._id,
          area: updateData.area ?? patient.area ?? '',
          houseNo: updateData.houseNo ?? patient.houseNo ?? '',
          phone: updateData.phone ?? patient.phone ?? '',
          registrationDoneBy: 'Self (Head of Family)',
          membersCount: 1,
        });
        updateData.familyId = nextFamId;
        updateData.familyRef = createdFam._id;
        updateData.isHead = true;
        updateData.relation = 'SELF';
        linkedFamily = createdFam;
      } else {
        const headPatId = `P-${nextFamId}-1`;
        const headPat = await Patient.create({
          patientId: headPatId,
          familyId: nextFamId,
          name: cleanHead,
          isHead: true,
          relation: 'SELF',
          area: updateData.area ?? patient.area ?? '',
          houseNo: updateData.houseNo ?? patient.houseNo ?? '',
          phone: updateData.phone ?? patient.phone ?? '',
          gender: 'Male',
        });
        const createdFam = await Family.create({
          familyId: nextFamId,
          headName: cleanHead,
          headPatientId: headPat._id,
          area: updateData.area ?? patient.area ?? '',
          houseNo: updateData.houseNo ?? patient.houseNo ?? '',
          phone: updateData.phone ?? patient.phone ?? '',
          registrationDoneBy: 'Self (Head of Family)',
          membersCount: 2,
        });
        await Patient.findByIdAndUpdate(headPat._id, { $set: { familyRef: createdFam._id } });
        updateData.familyId = nextFamId;
        updateData.familyRef = createdFam._id;
        updateData.isHead = false;
        updateData.relation =
          updateData.relation && String(updateData.relation).toUpperCase() !== 'INDIVIDUAL'
            ? updateData.relation
            : 'Member';
        updateData.registrationDoneBy = 'Family Member';
        linkedFamily = createdFam;
      }
    } else if (familyAction === 'unlink') {
      updateData.familyId = '';
      updateData.familyRef = null;
      updateData.isHead = false;
      updateData.relation = 'INDIVIDUAL';
    }

    Object.assign(patient, updateData);
    await patient.save();

    if (patient.familyId !== oldFamilyId) {
      await Promise.all([
        Visit.updateMany({ patientId: patient.patientId }, { $set: { familyRef: patient.familyRef || null } }),
        LabReport.updateMany({ patientId: patient.patientId }, { $set: { familyRef: patient.familyRef || null } }),
      ]);
      if (oldFamilyId) {
        const oldCount = await Patient.countDocuments({ familyId: oldFamilyId });
        await Family.findOneAndUpdate({ familyId: oldFamilyId }, { membersCount: oldCount });
      }
      if (patient.familyId) {
        const newCount = await Patient.countDocuments({ familyId: patient.familyId });
        linkedFamily = await Family.findOneAndUpdate(
          { familyId: patient.familyId },
          { membersCount: newCount },
          { new: true }
        );
      }
    } else if (patient.familyId) {
      linkedFamily = await Family.findOne({ familyId: patient.familyId });
    }

    // If patient name changed and this patient is Family Head, sync headName on Family
    if (updateData.name && updateData.name.trim() !== oldName) {
      const newName = updateData.name.trim();
      if (patient.isHead && patient.familyId) {
        linkedFamily = await Family.findOneAndUpdate(
          { familyId: patient.familyId },
          { $set: { headName: newName } },
          { new: true }
        );
      }
    }

    // If this patient is the Family Head, sync shared address/contact fields back to Family
    if (patient.isHead && patient.familyId) {
      const famSync = {};
      if (updateData.houseNo !== undefined) famSync.houseNo = patient.houseNo || '';
      if (updateData.area !== undefined) famSync.area = patient.area || '';
      if (updateData.phone !== undefined) famSync.phone = patient.phone || '';
      if (Object.keys(famSync).length > 0) {
        linkedFamily = await Family.findOneAndUpdate(
          { familyId: patient.familyId },
          { $set: famSync },
          { new: true }
        );
      }
    }

    // Auto-save updated Master Data
    if (patient.area) await autoSaveMasterItem('area', patient.area);
    if (patient.allergies?.length > 0) {
      for (const al of patient.allergies) {
        await autoSaveMasterItem('allergy', al);
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Patient updated successfully',
      patient,
      family: linkedFamily,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to update patient',
      error: error.message,
    });
  }
};

// @desc    Delete Patient record
// @route   DELETE /api/patients/:id
// @access  Private
export const deletePatient = async (req, res) => {
  try {
    const { id } = req.params;

    let patient = null;
    if (mongoose.isValidObjectId(id)) {
      patient = await Patient.findById(id);
    }
    if (!patient) {
      patient = await Patient.findOne({ patientId: id });
    }

    if (!patient) {
      return res.status(404).json({
        success: false,
        message: 'Patient not found',
      });
    }

    const { familyId, isHead, patientId } = patient;
    await patient.deleteOne();

    // Cascade delete all records linked to this patient
    const [deletedVisits, deletedLabReports, deletedCertificates] = await Promise.all([
      Visit.deleteMany({ patientId }),
      LabReport.deleteMany({ patientId }),
      Certificate.deleteMany({ patientId }),
    ]);

    // Check remaining members in this family
    const remainingMembers = await Patient.find({ familyId }).sort({ createdAt: 1 });
    const remainingCount = remainingMembers.length;

    if (remainingCount === 0 && familyId) {
      // No members left in family -> clean up orphan Family and any family-level records
      await Promise.all([
        Family.deleteOne({ familyId }),
        Visit.deleteMany({ familyId }),
        LabReport.deleteMany({ familyId }),
      ]);
    } else if (familyId) {
      // Recalculate family due from remaining visits
      const remainingFamilyVisits = await Visit.find({ familyId }).select('charge received due').lean();
      const totalCharge = remainingFamilyVisits.reduce((acc, v) => acc + Number(v.charge || 0), 0);
      const totalReceived = remainingFamilyVisits.reduce((acc, v) => acc + Number(v.received || 0), 0);
      const newFamDue = Math.max(0, totalCharge - totalReceived);

      const familyUpdate = {
        membersCount: remainingCount,
        familyDue: newFamDue,
      };

      // If the deleted patient was the Family Head, promote the next remaining member
      if (isHead && remainingMembers[0]) {
        const nextHead = remainingMembers[0];
        await Patient.updateOne(
          { _id: nextHead._id },
          { $set: { isHead: true, relation: 'Self' } }
        );
        familyUpdate.headName = nextHead.name;
        familyUpdate.headPatientId = nextHead._id;
      }

      await Family.findOneAndUpdate({ familyId }, { $set: familyUpdate });
    }

    return res.status(200).json({
      success: true,
      message: 'Patient and all related records deleted successfully',
      deleted: {
        visits: deletedVisits.deletedCount || 0,
        labReports: deletedLabReports.deletedCount || 0,
        certificates: deletedCertificates.deletedCount || 0,
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to delete patient',
      error: error.message,
    });
  }
};

// @desc    Merge a duplicate patient record into the primary patient record
// @route   POST /api/patients/merge
// @access  Private
export const mergePatients = async (req, res) => {
  try {
    const { primaryPatientId, duplicatePatientId } = req.body;
    if (!primaryPatientId || !duplicatePatientId) {
      return res.status(400).json({
        success: false,
        message: 'Both primaryPatientId and duplicatePatientId are required',
      });
    }
    if (String(primaryPatientId).trim() === String(duplicatePatientId).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Cannot merge a patient into themselves',
      });
    }

    const [primary, duplicate] = await Promise.all([
      Patient.findOne({ patientId: primaryPatientId }),
      Patient.findOne({ patientId: duplicatePatientId }),
    ]);

    if (!primary || !duplicate) {
      return res.status(404).json({
        success: false,
        message: 'One or both patient records were not found',
      });
    }

    // 1. Move all Visits, LabReports, and Certificates from duplicate -> primary
    const [visitMoveRes, labMoveRes, certMoveRes] = await Promise.all([
      Visit.updateMany(
        { $or: [{ patientRef: duplicate._id }, { patientId: duplicate.patientId }] },
        {
          $set: {
            patientId: primary.patientId,
            patientRef: primary._id,
            familyRef: primary.familyRef || null,
          },
        }
      ),
      LabReport.updateMany(
        { $or: [{ patientRef: duplicate._id }, { patientId: duplicate.patientId }] },
        {
          $set: {
            patientId: primary.patientId,
            patientRef: primary._id,
            familyRef: primary.familyRef || null,
          },
        }
      ),
      Certificate.updateMany(
        { $or: [{ patientRef: duplicate._id }, { patientId: duplicate.patientId }] },
        {
          $set: {
            patientId: primary.patientId,
            patientRef: primary._id,
          },
        }
      ),
    ]);

    // 2. Fill blank demographic fields on primary from duplicate & merge allergies
    if (!primary.age && duplicate.age) {
      primary.age = duplicate.age;
      primary.ageRecordedAt = duplicate.ageRecordedAt || duplicate.createdAt || new Date();
    }
    if (!primary.dob && duplicate.dob) primary.dob = duplicate.dob;
    if ((!primary.gender || primary.gender === 'Not Specified') && duplicate.gender) {
      primary.gender = duplicate.gender;
    }
    if (!primary.bloodGroup && duplicate.bloodGroup) primary.bloodGroup = duplicate.bloodGroup;
    if (!primary.phone && duplicate.phone) primary.phone = duplicate.phone;
    if (!primary.houseNo && duplicate.houseNo) primary.houseNo = duplicate.houseNo;
    if (!primary.area && duplicate.area) primary.area = duplicate.area;

    const mergedAllergies = [
      ...(Array.isArray(primary.allergies) ? primary.allergies : []),
      ...(Array.isArray(duplicate.allergies) ? duplicate.allergies : []),
    ]
      .map((a) => String(a || '').trim().toUpperCase())
      .filter(Boolean);
    primary.allergies = [...new Set(mergedAllergies)];

    // 3. Recalculate primary patient's totalDue & deposit from all combined visits
    const patAgg = await Visit.aggregate([
      { $match: { patientId: primary.patientId } },
      { $group: { _id: null, totalCharge: { $sum: '$charge' }, totalReceived: { $sum: '$received' } } },
    ]);
    const pNet = (patAgg[0]?.totalCharge || 0) - (patAgg[0]?.totalReceived || 0);
    primary.totalDue = pNet > 0 ? pNet : 0;
    primary.deposit = pNet < 0 ? Math.abs(pNet) : 0;
    await primary.save();

    // 4. Delete the duplicate patient document
    const oldFamilyId = duplicate.familyId || '';
    const wasOldHead = Boolean(duplicate.isHead);
    await Patient.findByIdAndDelete(duplicate._id);

    // 5. Update affected families (oldFamilyId and primary.familyId)
    const recalcFamily = async (famId, checkHeadPromotion = false) => {
      if (!famId) return null;
      const famDoc = await Family.findOne({ familyId: famId });
      if (!famDoc) return null;
      const members = await Patient.find({ familyId: famId }).sort({ createdAt: 1 });
      if (members.length === 0) {
        await Family.deleteOne({ _id: famDoc._id });
        return null;
      }
      const famAgg = await Visit.aggregate([
        { $match: { familyRef: famDoc._id } },
        { $group: { _id: null, totalCharge: { $sum: '$charge' }, totalReceived: { $sum: '$received' } } },
      ]);
      const fNet = (famAgg[0]?.totalCharge || 0) - (famAgg[0]?.totalReceived || 0);
      famDoc.membersCount = members.length;
      famDoc.familyDue = fNet > 0 ? fNet : 0;
      famDoc.familyDeposit = fNet < 0 ? Math.abs(fNet) : 0;
      if (checkHeadPromotion && (wasOldHead || String(famDoc.headPatientId) === String(duplicate._id))) {
        const nextHead = members[0];
        await Patient.updateOne({ _id: nextHead._id }, { $set: { isHead: true, relation: 'Self' } });
        famDoc.headName = nextHead.name;
        famDoc.headPatientId = nextHead._id;
      }
      await famDoc.save();
      return famDoc.toObject();
    };

    if (oldFamilyId && oldFamilyId !== primary.familyId) {
      await recalcFamily(oldFamilyId, true);
    }
    const primaryFamily = primary.familyId
      ? await recalcFamily(primary.familyId, oldFamilyId === primary.familyId)
      : null;

    return res.status(200).json({
      success: true,
      message: `Merged ${duplicate.name} (${duplicate.patientId}) into ${primary.name} (${primary.patientId})`,
      patient: primary.toObject(),
      family: primaryFamily,
      moved: {
        visits: visitMoveRes.modifiedCount || 0,
        labReports: labMoveRes.modifiedCount || 0,
        certificates: certMoveRes.modifiedCount || 0,
      },
    });
  } catch (error) {
    console.error('Error merging patients:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to merge patient records',
      error: error.message,
    });
  }
};

