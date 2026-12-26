import Family from '../models/Family.js';
import Patient from '../models/Patient.js';
import Counter from '../models/Counter.js';
import Visit from '../models/Visit.js';
import LabReport from '../models/LabReport.js';
import Certificate from '../models/Certificate.js';
import { autoSaveMasterItem } from './masterDataController.js';
import { toUpperTrim, toUpperArray, parseClientTimestamp } from '../utils/textUtils.js';
import {
  escapeRegex,
  buildFamilyIdCandidates,
  buildPatientIdCandidates,
} from '../utils/searchHelpers.js';

// Helper: Get or initialize next 5-digit sequence starting with 00001
export const getNextFamilyIdValue = async () => {
  let counter = await Counter.findOne({ id: 'familyId' });
  let nextSeq = counter ? counter.seq : 1;
  let familyId = String(nextSeq).padStart(5, '0');

  // Verify next familyId is truly available in database
  while (await Family.exists({ familyId })) {
    nextSeq += 1;
    familyId = String(nextSeq).padStart(5, '0');
  }

  // Keep counter aligned
  if (!counter || counter.seq !== nextSeq) {
    await Counter.findOneAndUpdate(
      { id: 'familyId' },
      { $set: { seq: nextSeq } },
      { upsert: true, returnDocument: 'after' }
    );
  }

  return familyId;
};

// @desc    Preview the next available 5-digit Family ID
// @route   GET /api/families/next-id
// @access  Private
export const getNextFamilyIdPreview = async (req, res) => {
  try {
    const nextId = await getNextFamilyIdValue();
    return res.status(200).json({
      success: true,
      nextFamilyId: nextId,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to preview next Family ID',
      error: error.message,
    });
  }
};

// @desc    Register a new Family Head & automatically register as Patient
// @route   POST /api/families
// @access  Private
export const registerFamilyHead = async (req, res) => {
  try {
    const {
      headName,
      age,
      dob,
      ageRecordedAt,
      gender,
      bloodGroup,
      allergies,
      area,
      houseNo,
      registrationDoneBy,
      phone,
    } = req.body;

    if (!headName || !headName.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Family head name is required',
      });
    }

    const normalizedHeadName = toUpperTrim(headName);
    const existingHeadFamily = await Family.findOne({ headName: normalizedHeadName });
    if (existingHeadFamily) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_HEAD',
        message: `Head "${normalizedHeadName}" is already registered (Family ID: FAM-${existingHeadFamily.familyId}).`,
      });
    }

    // Atomically find next non-conflicting 5-digit family ID starting with 00001
    let counter = await Counter.findOne({ id: 'familyId' });
    let currentSeq = counter ? counter.seq : 1;
    let familyId = String(currentSeq).padStart(5, '0');

    // Auto-advance if familyId is already taken
    while (await Family.exists({ familyId })) {
      currentSeq += 1;
      familyId = String(currentSeq).padStart(5, '0');
    }

    // Persist counter forward for next registration
    await Counter.findOneAndUpdate(
      { id: 'familyId' },
      { $set: { seq: currentSeq + 1 } },
      { upsert: true, returnDocument: 'after' }
    );

    // 1. Create the Family Head as a Patient directly in MongoDB
    let patientSeq = 1;
    let patientId = `P-${familyId}-${patientSeq}`;
    while (await Patient.exists({ patientId })) {
      patientSeq += 1;
      patientId = `P-${familyId}-${patientSeq}`;
    }

    const patientAllergies = toUpperArray(allergies);

    const normalizedArea = toUpperTrim(area);
    const normalizedHouseNo = toUpperTrim(houseNo);

    const offlineCreatedAt = parseClientTimestamp(req.body.createdAt);
    const createdTimestampFields = offlineCreatedAt
      ? { createdAt: offlineCreatedAt, updatedAt: offlineCreatedAt }
      : {};

    const patient = await Patient.create({
      patientId,
      familyId,
      name: normalizedHeadName,
      age: toUpperTrim(age),
      dob: dob ? String(dob).trim() : '',
      ageRecordedAt: ageRecordedAt ? new Date(ageRecordedAt) : (age ? new Date() : null),
      gender: gender ? String(gender).trim() : '',
      bloodGroup: toUpperTrim(bloodGroup),
      allergies: patientAllergies,
      area: normalizedArea,
      houseNo: normalizedHouseNo,
      phone: phone ? phone.trim() : '',
      relation: 'Self',
      isHead: true,
      registrationDoneBy: registrationDoneBy || 'Self (Head of Family)',
      ...createdTimestampFields,
    });

    // 2. Create the Family record linking to the Patient
    const family = await Family.create({
      familyId,
      headName: normalizedHeadName,
      headPatientId: patient._id,
      area: normalizedArea,
      houseNo: normalizedHouseNo,
      phone: phone ? phone.trim() : '',
      registrationDoneBy: registrationDoneBy || 'Self (Head of Family)',
      membersCount: 1,
      ...createdTimestampFields,
    });
    patient.familyRef = family._id;
    await patient.save(offlineCreatedAt ? { timestamps: false } : undefined);

    // 3. Auto-save location & allergy entries into Master Data for future autocomplete
    if (normalizedArea) {
      await autoSaveMasterItem('area', normalizedArea);
    }
    if (patientAllergies.length > 0) {
      for (const allergy of patientAllergies) {
        await autoSaveMasterItem('allergy', allergy);
      }
    }

    return res.status(201).json({
      success: true,
      message: 'Family head and patient record registered successfully',
      family,
      patient,
    });
  } catch (error) {
    console.error('Error registering family head:', error);
    return res.status(500).json({
      success: false,
      message: error.message || 'Failed to register family head',
      error: error.message,
    });
  }
};

// @desc    Get all registered families with search filter
// @route   GET /api/families
// @access  Private
export const getFamilies = async (req, res) => {
  try {
    const { search, limit: reqLimit } = req.query;
    const maxLimit = Math.min(Math.max(parseInt(reqLimit, 10) || 50, 1), 50000);
    const hasSearch = Boolean(search && search.trim());
    const rawSearch = hasSearch ? search.trim() : '';
    const searchUpper = rawSearch.toUpperCase();
    let query = {};
    let candidateFamIdArr = [];

    if (hasSearch) {
      const regex = new RegExp(escapeRegex(rawSearch), 'i');

      candidateFamIdArr = buildFamilyIdCandidates(rawSearch);
      const { stripped: pidStripped, candidates: pidCandidates } = buildPatientIdCandidates(rawSearch);

      // Also search patients for matching member names, patient IDs, etc.
      const patientOrConditions = [
        { name: regex },
        { patientId: regex },
        ...(pidCandidates.length > 0 ? [{ patientId: { $in: pidCandidates } }] : []),
        ...(pidStripped ? [{ patientId: new RegExp(escapeRegex(pidStripped), 'i') }] : []),
        { phone: regex },
        { area: regex },
      ];
      const matchingPatients = await Patient.find({ $or: patientOrConditions }, 'familyId')
        .limit(200)
        .lean();
      const matchingPatientFamIds = matchingPatients.map((p) => p.familyId).filter(Boolean);

      const allFamIds = Array.from(new Set([...candidateFamIdArr, ...matchingPatientFamIds]));

      query = {
        $or: [
          { familyId: regex },
          { headName: regex },
          { area: regex },
          { phone: regex },
          ...(allFamIds.length > 0 ? [{ familyId: { $in: allFamIds } }] : []),
        ],
      };
    }

    const fetchLimit = hasSearch ? Math.max(maxLimit, 200) : maxLimit;

    const [totalCount, families] = await Promise.all([
      Family.countDocuments(query),
      Family.find(query)
        .sort({ createdAt: -1 })
        .limit(fetchLimit)
        .populate('headPatientId', 'age dob ageRecordedAt gender bloodGroup allergies houseNo area')
        .lean(),
    ]);

    const familyIds = families.map((f) => f.familyId);
    const members = familyIds.length
      ? await Patient.find({ familyId: { $in: familyIds } })
          .select('patientId familyId name relation isHead allergies age dob ageRecordedAt gender phone houseNo area')
          .sort({ isHead: -1, createdAt: 1 })
          .lean()
      : [];

    const membersByFamId = {};
    for (const m of members) {
      if (!membersByFamId[m.familyId]) {
        membersByFamId[m.familyId] = [];
      }
      membersByFamId[m.familyId].push(m);
    }

    let enrichedFamilies = families.map((fam) => ({
      ...fam,
      members: membersByFamId[fam.familyId] || [],
      membersCount: (membersByFamId[fam.familyId] || []).length || fam.membersCount || 1,
    }));

    if (hasSearch && searchUpper) {
      const famCandSet = new Set(candidateFamIdArr.map((x) => String(x).toUpperCase()));
      const rankFamily = (fam) => {
        const head = (fam.headName || '').toUpperCase();
        const headPos = head.indexOf(searchUpper);
        if (headPos === 0) return [0, 0, head];
        if (headPos > 0) return [1, headPos, head];

        const fid = (fam.familyId || '').toUpperCase();
        if (famCandSet.has(fid) || fid.includes(searchUpper)) return [2, 0, head];

        let bestMemberPos = 9999;
        for (const m of fam.members || []) {
          const mName = (m.name || '').toUpperCase();
          const mPid = (m.patientId || '').toUpperCase();
          if (mPid.includes(searchUpper)) {
            bestMemberPos = Math.min(bestMemberPos, 0);
          } else {
            const mp = mName.indexOf(searchUpper);
            if (mp !== -1) bestMemberPos = Math.min(bestMemberPos, mp);
          }
        }
        if (bestMemberPos < 9999) return [3, bestMemberPos, head];

        return [4, 0, head];
      };

      enrichedFamilies.sort((a, b) => {
        const [ta, pa, ha] = rankFamily(a);
        const [tb, pb, hb] = rankFamily(b);
        if (ta !== tb) return ta - tb;
        if (pa !== pb) return pa - pb;
        return ha.localeCompare(hb);
      });
      enrichedFamilies = enrichedFamilies.slice(0, maxLimit);
    }

    return res.status(200).json({
      success: true,
      count: enrichedFamilies.length,
      totalCount,
      data: enrichedFamilies,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve families',
      error: error.message,
    });
  }
};

// @desc    Get single family with all member records
// @route   GET /api/families/:familyId
// @access  Private
export const getFamilyDetails = async (req, res) => {
  try {
    const { familyId } = req.params;
    const family = await Family.findOne({ familyId });

    if (!family) {
      return res.status(404).json({
        success: false,
        message: 'Family not found',
      });
    }

    const members = await Patient.find({ familyId }).sort({ isHead: -1, createdAt: 1 });

    return res.status(200).json({
      success: true,
      family,
      members,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve family details',
      error: error.message,
    });
  }
};

// @desc    Update Family and linked Head Patient record
// @route   PUT /api/families/:familyId
// @access  Private
export const updateFamily = async (req, res) => {
  try {
    const { familyId } = req.params;
    const {
      headName,
      age,
      dob,
      ageRecordedAt,
      gender,
      bloodGroup,
      allergies,
      area,
      houseNo,
      registrationDoneBy,
      phone,
    } = req.body;

    const family = await Family.findOne({ familyId });
    if (!family) {
      return res.status(404).json({
        success: false,
        message: 'Family not found',
      });
    }

    if (headName && headName.trim()) {
      const normalizedHeadName = toUpperTrim(headName);
      const duplicateHeadFamily = await Family.findOne({
        headName: normalizedHeadName,
        familyId: { $ne: familyId },
      });
      if (duplicateHeadFamily) {
        return res.status(409).json({
          success: false,
          code: 'DUPLICATE_HEAD',
          message: `Head "${normalizedHeadName}" is already registered (Family ID: FAM-${duplicateHeadFamily.familyId}).`,
        });
      }
      family.headName = normalizedHeadName;
    }
    if (area !== undefined) {
      family.area = toUpperTrim(area);
    }
    if (houseNo !== undefined) family.houseNo = toUpperTrim(houseNo);
    if (phone !== undefined) family.phone = phone.trim();
    if (registrationDoneBy) family.registrationDoneBy = registrationDoneBy;

    await family.save();

    // Also update the linked Head Patient record
    const patientAllergies = toUpperArray(allergies);
    const headPatientUpdate = {
      name: family.headName,
      age: age !== undefined ? toUpperTrim(age) : '',
      gender: gender !== undefined ? String(gender).trim() : '',
      bloodGroup: toUpperTrim(bloodGroup),
      allergies: patientAllergies,
      area: family.area,
      houseNo: family.houseNo,
      phone: family.phone,
      registrationDoneBy: family.registrationDoneBy,
    };
    if (dob !== undefined) {
      headPatientUpdate.dob = dob ? String(dob).trim() : '';
    }
    if (ageRecordedAt !== undefined) {
      headPatientUpdate.ageRecordedAt = ageRecordedAt ? new Date(ageRecordedAt) : null;
    } else if (age !== undefined && String(age).trim()) {
      headPatientUpdate.ageRecordedAt = new Date();
    }

    const headPatient = await Patient.findOneAndUpdate(
      { familyId, isHead: true },
      {
        $set: headPatientUpdate,
      },
      { new: true }
    );

    // Auto-save any new area or allergies to Master Data
    if (family.area) await autoSaveMasterItem('area', family.area);
    if (patientAllergies.length > 0) {
      for (const al of patientAllergies) {
        await autoSaveMasterItem('allergy', al);
      }
    }

    return res.status(200).json({
      success: true,
      message: 'Family and patient records updated successfully',
      family,
      patient: headPatient,
    });
  } catch (error) {
    console.error('Error updating family:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to update family',
      error: error.message,
    });
  }
};

// @desc    Delete Family and all associated Patient members
// @route   DELETE /api/families/:familyId
// @access  Private
export const deleteFamily = async (req, res) => {
  try {
    const { familyId } = req.params;

    const family = await Family.findOneAndDelete({ familyId });
    if (!family) {
      return res.status(404).json({
        success: false,
        message: 'Family not found',
      });
    }

    // Collect all patientIds in this family before deleting them
    const familyPatients = await Patient.find({ familyId }).select('patientId').lean();
    const patientIds = familyPatients.map((p) => p.patientId).filter(Boolean);

    // Cascade delete all associated patients, visits, lab reports, and certificates
    const [deletedPatients, deletedVisits, deletedLabReports, deletedCertificates] = await Promise.all([
      Patient.deleteMany({ familyId }),
      Visit.deleteMany({
        $or: [
          { familyId },
          ...(patientIds.length > 0 ? [{ patientId: { $in: patientIds } }] : []),
        ],
      }),
      LabReport.deleteMany({
        $or: [
          { familyId },
          ...(patientIds.length > 0 ? [{ patientId: { $in: patientIds } }] : []),
        ],
      }),
      patientIds.length > 0
        ? Certificate.deleteMany({ patientId: { $in: patientIds } })
        : Promise.resolve({ deletedCount: 0 }),
    ]);

    return res.status(200).json({
      success: true,
      message: `Family FAM-${familyId} and ${deletedPatients.deletedCount} linked patient(s), ${deletedVisits.deletedCount} visit(s), ${deletedLabReports.deletedCount} lab report(s), and ${deletedCertificates.deletedCount} certificate(s) deleted successfully`,
    });
  } catch (error) {
    console.error('Error deleting family:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to delete family',
      error: error.message,
    });
  }
};

