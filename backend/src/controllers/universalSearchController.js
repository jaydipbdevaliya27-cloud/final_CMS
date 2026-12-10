import Family from '../models/Family.js';
import Patient from '../models/Patient.js';
import {
  escapeRegex,
  isExplicitFamQuery,
  isExplicitPidQuery,
  buildFamilyIdCandidates,
  buildPatientIdCandidates,
} from '../utils/searchHelpers.js';

/**
 * @desc    Universal Search for Patient / Family
 *          - When searched via Family ID: returns ALL family members under that Family ID
 *          - When searched via Patient ID, Patient Name, Area, Phone: returns ONLY the matched patient(s)
 * @route   GET /api/universal-search
 * @access  Private (Doctor protected)
 */
export const universalSearch = async (req, res) => {
  try {
    const rawQuery = (req.query.q || req.query.search || '').trim();

    if (!rawQuery) {
      return res.status(200).json({
        success: true,
        query: '',
        count: 0,
        data: [],
      });
    }

    const safeRegex = new RegExp(escapeRegex(rawQuery), 'i');

    // 1. Determine whether this search is explicitly for a Family ID:
    // Examples: "FAM-00001", "fam 00001", "FAM-1", "FAM 1", "fam1"
    const isExplicitFamSearch = isExplicitFamQuery(rawQuery);
    const isPureDigits = /^\d+$/.test(rawQuery);
    const isPidPattern = isExplicitPidQuery(rawQuery);

    if (isExplicitFamSearch || (isPureDigits && rawQuery.length <= 6 && !isPidPattern)) {
      const candidateFamIdArr = buildFamilyIdCandidates(rawQuery);
      const families = await Family.find({
        $or: [
          ...(isExplicitFamSearch ? [{ familyId: safeRegex }] : []),
          ...(candidateFamIdArr.length > 0 ? [{ familyId: { $in: candidateFamIdArr } }] : []),
        ],
      })
        .select('familyId')
        .limit(10)
        .lean();

      if (families.length > 0 || isExplicitFamSearch) {
        const matchedFamilyIds = families.map((f) => f.familyId);
        const members = matchedFamilyIds.length
          ? await Patient.find({ familyId: { $in: matchedFamilyIds } })
              .select('patientId familyId name relation isHead age gender bloodGroup allergies area phone totalDue createdAt')
              .sort({ isHead: -1, createdAt: 1 })
              .limit(30)
              .lean()
          : [];

        return res.status(200).json({
          success: true,
          query: rawQuery,
          searchType: 'family',
          count: members.length,
          data: members,
        });
      }
    }

    // 2. Search via Patient ID (PT-000001, PT-1, P-1), Name, Area, or Phone
    const { stripped: pidStripped, candidates: pidCandidates } = buildPatientIdCandidates(rawQuery);

    const patientOrConditions = [
      { patientId: safeRegex },
      ...(pidCandidates.length > 0 ? [{ patientId: { $in: pidCandidates } }] : []),
      ...(pidStripped ? [{ patientId: new RegExp(escapeRegex(pidStripped), 'i') }] : []),
    ];

    if (!isPidPattern) {
      patientOrConditions.push(
        { name: safeRegex },
        { phone: safeRegex },
        { area: safeRegex }
      );
    }

    const patients = await Patient.find({ $or: patientOrConditions })
      .select('patientId familyId name relation isHead age gender bloodGroup allergies area phone totalDue createdAt')
      .limit(50)
      .lean();

      // Sort patients by relevance to query
      const queryUpper = rawQuery.toUpperCase();
      patients.sort((a, b) => {
        const aName = (a.name || '').toUpperCase();
        const bName = (b.name || '').toUpperCase();
        const aExact = aName === queryUpper;
        const bExact = bName === queryUpper;
        if (aExact && !bExact) return -1;
        if (!aExact && bExact) return 1;

        const aStarts = aName.startsWith(queryUpper);
        const bStarts = bName.startsWith(queryUpper);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;

        const aPid = (a.patientId || '').toUpperCase();
        const bPid = (b.patientId || '').toUpperCase();
        const aPidStarts = aPid.startsWith(queryUpper);
        const bPidStarts = bPid.startsWith(queryUpper);
        if (aPidStarts && !bPidStarts) return -1;
        if (!aPidStarts && bPidStarts) return 1;

        const aWordStarts = aName.split(/\s+/).some((w) => w.startsWith(queryUpper));
        const bWordStarts = bName.split(/\s+/).some((w) => w.startsWith(queryUpper));
        if (aWordStarts && !bWordStarts) return -1;
        if (!aWordStarts && bWordStarts) return 1;

        return aName.length - bName.length || aName.localeCompare(bName);
      });

      return res.status(200).json({
        success: true,
        query: rawQuery,
        searchType: 'patient',
        count: patients.length,
        data: patients.slice(0, 30),
      });
  } catch (error) {
    console.error('Universal search error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to execute universal search',
      error: error.message,
    });
  }
};
