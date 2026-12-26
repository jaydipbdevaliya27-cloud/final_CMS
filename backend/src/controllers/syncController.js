import mongoose from 'mongoose';
import SyncRecord from '../models/SyncRecord.js';
import Family from '../models/Family.js';
import Visit from '../models/Visit.js';
import Patient from '../models/Patient.js';
import LabReport from '../models/LabReport.js';
import { registerFamilyHead, updateFamily, deleteFamily } from './familyController.js';
import { addPatientMember, updatePatient, deletePatient } from './patientController.js';
import { recordVisit, updateVisit, collectDue, performVisitDeletion } from './visitController.js';
import { createCut, updateCut, deleteCut } from './cutController.js';
import { createExpense, updateExpense, deleteExpense } from './expenseController.js';
import { addMasterItem, updateMasterItem, deleteMasterItem } from './masterDataController.js';

const ID_MAP_BUCKETS = ['families', 'patients', 'visits', 'cuts', 'expenses', 'masterData'];

/**
 * Invoke an Express controller handler in-process so offline sync reuses
 * all existing validation, ID generation, dues recalculation, and master-data logic.
 */
const invokeController = (handler, { body = {}, params = {}, query = {}, doctor = null }) =>
  new Promise((resolve, reject) => {
    let statusCode = 200;
    const req = { body, params, query, doctor };
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      json(data) {
        resolve({ statusCode, data });
        return this;
      },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });

const isTempId = (val, prefix) => typeof val === 'string' && val.startsWith(prefix);

const resolveIdFromMap = async (rawId, prefix, bucket, idMap) => {
  if (!isTempId(rawId, prefix)) return rawId;
  if (idMap[bucket]?.[rawId]) return idMap[bucket][rawId];

  const fieldPath = `idMapping.${bucket}.${rawId}`;
  const prior = await SyncRecord.findOne({ [fieldPath]: { $exists: true } })
    .select('idMapping')
    .lean();
  const mapped = prior?.idMapping?.[bucket]?.[rawId];
  if (mapped) {
    idMap[bucket][rawId] = mapped;
    return mapped;
  }
  return null;
};

const resolveEntityRef = async (rawId, prefix, bucket, idField, idMap) => {
  if (!isTempId(rawId, prefix)) return rawId;
  const mapped = await resolveIdFromMap(rawId, prefix, bucket, idMap);
  return mapped?.[idField] || rawId;
};

const emptyIdMapping = () => ({
  families: {},
  patients: {},
  visits: {},
  cuts: {},
  expenses: {},
  masterData: {},
});

const mergeIdMapping = (target, addition) => {
  for (const bucket of ID_MAP_BUCKETS) {
    if (addition?.[bucket]) {
      Object.assign(target[bucket], addition[bucket]);
    }
  }
};

const OP_EXECUTORS = {
  CREATE_FAMILY: async (op, idMap, doctor) => {
    const { payload = {}, clientFamilyId, clientHeadPatientId } = op;
    const { statusCode, data } = await invokeController(registerFamilyHead, {
      body: {
        ...payload,
        createdAt: payload.createdAt || op.createdAt,
      },
      doctor,
    });

    const idMapping = emptyIdMapping();
    if (data?.success && data.family) {
      if (clientFamilyId) {
        idMapping.families[clientFamilyId] = {
          _id: String(data.family._id),
          familyId: data.family.familyId,
        };
      }
      if (clientHeadPatientId && data.patient) {
        idMapping.patients[clientHeadPatientId] = {
          _id: String(data.patient._id),
          patientId: data.patient.patientId,
          familyId: data.family.familyId,
        };
      }
      return { ok: true, statusCode, data, idMapping };
    }

    if (statusCode === 409 && data?.code === 'DUPLICATE_HEAD' && payload.headName) {
      const existingFam = await Family.findOne({
        headName: String(payload.headName).trim().toUpperCase(),
      })
        .populate('headPatientId')
        .lean();
      if (existingFam) {
        if (clientFamilyId) {
          idMapping.families[clientFamilyId] = {
            _id: String(existingFam._id),
            familyId: existingFam.familyId,
          };
        }
        if (clientHeadPatientId && existingFam.headPatientId) {
          idMapping.patients[clientHeadPatientId] = {
            _id: String(existingFam.headPatientId._id),
            patientId: existingFam.headPatientId.patientId,
            familyId: existingFam.familyId,
          };
        }
        return {
          ok: true,
          statusCode: 200,
          data: {
            success: true,
            mergedExisting: true,
            family: existingFam,
            patient: existingFam.headPatientId || null,
          },
          idMapping,
        };
      }
    }

    return { ok: false, statusCode, data, idMapping };
  },

  UPDATE_FAMILY: async (op, idMap, doctor) => {
    const familyId = await resolveEntityRef(
      op.targetId || op.payload?.familyId,
      'OFF-FAM-',
      'families',
      'familyId',
      idMap
    );
    const { statusCode, data } = await invokeController(updateFamily, {
      params: { familyId },
      body: op.payload || {},
      doctor,
    });
    return { ok: Boolean(data?.success) || statusCode === 404, statusCode, data, idMapping: {} };
  },

  DELETE_FAMILY: async (op, idMap, doctor) => {
    const familyId = await resolveEntityRef(op.targetId, 'OFF-FAM-', 'families', 'familyId', idMap);
    const { statusCode, data } = await invokeController(deleteFamily, {
      params: { familyId },
      doctor,
    });
    return { ok: Boolean(data?.success) || statusCode === 404, statusCode, data, idMapping: {} };
  },

  CREATE_PATIENT: async (op, idMap, doctor) => {
    const { payload = {}, clientPatientId } = op;
    const resolvedFamilyId = await resolveEntityRef(payload.familyId, 'OFF-FAM-', 'families', 'familyId', idMap);
    const { statusCode, data } = await invokeController(addPatientMember, {
      body: {
        ...payload,
        familyId: resolvedFamilyId,
        createdAt: payload.createdAt || op.createdAt,
      },
      doctor,
    });

    const idMapping = emptyIdMapping();
    const pat = data?.patient || data?.existingPatient;
    if ((data?.success || (statusCode === 409 && pat)) && pat) {
      if (clientPatientId) {
        idMapping.patients[clientPatientId] = {
          _id: String(pat._id),
          patientId: pat.patientId,
          familyId: pat.familyId || resolvedFamilyId || '',
        };
      }
      return {
        ok: true,
        statusCode: data?.success ? statusCode : 200,
        data: data?.success ? data : { success: true, mergedExisting: true, patient: pat, family: data?.family || null },
        idMapping,
      };
    }
    return { ok: false, statusCode, data, idMapping };
  },

  UPDATE_PATIENT: async (op, idMap, doctor) => {
    const payload = { ...(op.payload || {}) };
    const targetId = await resolveEntityRef(
      op.targetId || payload.patientId || payload._id,
      'OFF-PAT-',
      'patients',
      'patientId',
      idMap
    );
    if (payload.familyId) {
      payload.familyId = await resolveEntityRef(payload.familyId, 'OFF-FAM-', 'families', 'familyId', idMap);
    }
    const { statusCode, data } = await invokeController(updatePatient, {
      params: { id: targetId },
      body: payload,
      doctor,
    });
    return { ok: Boolean(data?.success) || statusCode === 404, statusCode, data, idMapping: {} };
  },

  DELETE_PATIENT: async (op, idMap, doctor) => {
    const targetId = await resolveEntityRef(op.targetId, 'OFF-PAT-', 'patients', 'patientId', idMap);
    const { statusCode, data } = await invokeController(deletePatient, {
      params: { id: targetId },
      doctor,
    });
    return { ok: Boolean(data?.success) || statusCode === 404, statusCode, data, idMapping: {} };
  },

  CREATE_VISIT: async (op, idMap, doctor) => {
    const { payload = {}, clientVisitId, clientPatientId, clientFamilyId } = op;
    const resolvedPatientId = await resolveEntityRef(payload.patientId, 'OFF-PAT-', 'patients', 'patientId', idMap);
    const resolvedFamilyId = await resolveEntityRef(payload.familyId, 'OFF-FAM-', 'families', 'familyId', idMap);

    const { statusCode, data } = await invokeController(recordVisit, {
      body: {
        ...payload,
        patientId: resolvedPatientId,
        familyId: resolvedFamilyId,
        createdAt: payload.createdAt || op.createdAt,
      },
      doctor,
    });

    const idMapping = emptyIdMapping();
    if (data?.success && data.visit) {
      if (clientVisitId) {
        idMapping.visits[clientVisitId] = {
          _id: String(data.visit._id),
          patientId: data.visit.patientId,
          familyId: data.visit.familyId || resolvedFamilyId || '',
        };
      }
      if (clientPatientId && data.visit.patientId) {
        idMapping.patients[clientPatientId] = {
          _id: data.visit.patientRef ? String(data.visit.patientRef) : undefined,
          patientId: data.visit.patientId,
          familyId: data.visit.familyId || resolvedFamilyId || '',
        };
      }
      if (clientFamilyId && data.visit.familyId) {
        idMapping.families[clientFamilyId] = {
          _id: data.visit.familyRef ? String(data.visit.familyRef) : undefined,
          familyId: data.visit.familyId,
        };
      }
      return { ok: true, statusCode, data, idMapping };
    }
    return { ok: false, statusCode, data, idMapping };
  },

  UPDATE_VISIT: async (op, idMap, doctor) => {
    const targetId = await resolveEntityRef(op.targetId || op.payload?._id, 'OFF-VIS-', 'visits', '_id', idMap);
    const payload = { ...(op.payload || {}) };
    if (payload.patientId) {
      payload.patientId = await resolveEntityRef(payload.patientId, 'OFF-PAT-', 'patients', 'patientId', idMap);
    }
    if (payload.familyId) {
      payload.familyId = await resolveEntityRef(payload.familyId, 'OFF-FAM-', 'families', 'familyId', idMap);
    }
    const { statusCode, data } = await invokeController(updateVisit, {
      params: { id: targetId },
      body: {
        ...payload,
        editedAt: payload.editedAt || op.createdAt,
        updatedAt: payload.updatedAt || payload.editedAt || op.createdAt,
      },
      doctor,
    });
    return { ok: Boolean(data?.success) || statusCode === 404, statusCode, data, idMapping: {} };
  },

  DELETE_VISIT: async (op, idMap) => {
    const targetId = await resolveEntityRef(op.targetId, 'OFF-VIS-', 'visits', '_id', idMap);
    if (isTempId(targetId, 'OFF-VIS-')) {
      return { ok: true, statusCode: 200, data: { success: true, skippedUnsynced: true }, idMapping: {} };
    }
    const deleted = await performVisitDeletion(targetId);
    return {
      ok: true,
      statusCode: deleted ? 200 : 404,
      data: deleted
        ? { success: true, totalDue: deleted.patientDue, familyDue: deleted.famDue }
        : { success: true, alreadyDeleted: true },
      idMapping: {},
    };
  },

  COLLECT_DUE: async (op, idMap, doctor) => {
    const payload = { ...(op.payload || {}) };
    if (payload.patientId) {
      payload.patientId = await resolveEntityRef(payload.patientId, 'OFF-PAT-', 'patients', 'patientId', idMap);
    }
    if (payload.familyId) {
      payload.familyId = await resolveEntityRef(payload.familyId, 'OFF-FAM-', 'families', 'familyId', idMap);
    }
    const { statusCode, data } = await invokeController(collectDue, {
      body: {
        ...payload,
        createdAt: payload.createdAt || op.createdAt,
      },
      doctor,
    });
    const idMapping = emptyIdMapping();
    if (data?.success && op.clientVisitId && data.visit?._id) {
      idMapping.visits[op.clientVisitId] = {
        _id: String(data.visit._id),
        patientId: data.visit.patientId,
        familyId: payload.familyId || '',
      };
    }
    return { ok: Boolean(data?.success), statusCode, data, idMapping };
  },

  CREATE_CUT: async (op, idMap, doctor) => {
    const { payload = {}, clientCutId } = op;
    const { statusCode, data } = await invokeController(createCut, {
      body: {
        ...payload,
        createdAt: payload.createdAt || op.createdAt,
      },
      doctor,
    });
    const idMapping = emptyIdMapping();
    if (data?.success && data.cut) {
      if (clientCutId) {
        idMapping.cuts[clientCutId] = { _id: String(data.cut._id) };
      }
      return { ok: true, statusCode, data, idMapping };
    }
    return { ok: false, statusCode, data, idMapping };
  },

  UPDATE_CUT: async (op, idMap, doctor) => {
    const targetId = await resolveEntityRef(op.targetId, 'OFF-CUT-', 'cuts', '_id', idMap);
    const { statusCode, data } = await invokeController(updateCut, {
      params: { id: targetId },
      body: op.payload || {},
      doctor,
    });
    return { ok: Boolean(data?.success) || statusCode === 404, statusCode, data, idMapping: {} };
  },

  DELETE_CUT: async (op, idMap, doctor) => {
    const targetId = await resolveEntityRef(op.targetId, 'OFF-CUT-', 'cuts', '_id', idMap);
    if (isTempId(targetId, 'OFF-CUT-')) {
      return { ok: true, statusCode: 200, data: { success: true, skippedUnsynced: true }, idMapping: {} };
    }
    const { statusCode, data } = await invokeController(deleteCut, {
      params: { id: targetId },
      doctor,
    });
    return { ok: Boolean(data?.success) || statusCode === 404, statusCode, data, idMapping: {} };
  },

  CREATE_EXPENSE: async (op, idMap, doctor) => {
    const { payload = {}, clientExpenseId } = op;
    const { statusCode, data } = await invokeController(createExpense, {
      body: {
        ...payload,
        createdAt: payload.createdAt || op.createdAt,
      },
      doctor,
    });
    const idMapping = emptyIdMapping();
    if (data?.success && data.expense) {
      if (clientExpenseId) {
        idMapping.expenses[clientExpenseId] = { _id: String(data.expense._id) };
      }
      return { ok: true, statusCode, data, idMapping };
    }
    return { ok: false, statusCode, data, idMapping };
  },

  UPDATE_EXPENSE: async (op, idMap, doctor) => {
    const targetId = await resolveEntityRef(op.targetId, 'OFF-EXP-', 'expenses', '_id', idMap);
    const { statusCode, data } = await invokeController(updateExpense, {
      params: { id: targetId },
      body: op.payload || {},
      doctor,
    });
    return { ok: Boolean(data?.success) || statusCode === 404, statusCode, data, idMapping: {} };
  },

  DELETE_EXPENSE: async (op, idMap, doctor) => {
    const targetId = await resolveEntityRef(op.targetId, 'OFF-EXP-', 'expenses', '_id', idMap);
    if (isTempId(targetId, 'OFF-EXP-')) {
      return { ok: true, statusCode: 200, data: { success: true, skippedUnsynced: true }, idMapping: {} };
    }
    const { statusCode, data } = await invokeController(deleteExpense, {
      params: { id: targetId },
      doctor,
    });
    return { ok: Boolean(data?.success) || statusCode === 404, statusCode, data, idMapping: {} };
  },

  CREATE_MASTER_DATA: async (op, _idMap, doctor) => {
    const { payload = {}, clientMasterId } = op;
    const { statusCode, data } = await invokeController(addMasterItem, {
      body: {
        ...payload,
        createdAt: payload.createdAt || op.createdAt,
      },
      doctor,
    });
    const idMapping = emptyIdMapping();
    const item = data?.data || data?.item;
    if ((data?.success || (statusCode === 400 && item)) && item) {
      if (clientMasterId) {
        idMapping.masterData[clientMasterId] = { _id: String(item._id), type: item.type || payload.type };
      }
      return {
        ok: true,
        statusCode: data?.success ? statusCode : 200,
        data: data?.success ? data : { success: true, mergedExisting: true, data: item },
        idMapping,
      };
    }
    return { ok: false, statusCode, data, idMapping };
  },

  UPDATE_MASTER_DATA: async (op, idMap, doctor) => {
    const targetId = await resolveEntityRef(op.targetId, 'OFF-MD-', 'masterData', '_id', idMap);
    const { statusCode, data } = await invokeController(updateMasterItem, {
      params: { id: targetId },
      body: op.payload || {},
      doctor,
    });
    return { ok: Boolean(data?.success) || statusCode === 404, statusCode, data, idMapping: {} };
  },

  DELETE_MASTER_DATA: async (op, idMap, doctor) => {
    const targetId = await resolveEntityRef(op.targetId, 'OFF-MD-', 'masterData', '_id', idMap);
    if (isTempId(targetId, 'OFF-MD-')) {
      return { ok: true, statusCode: 200, data: { success: true, skippedUnsynced: true }, idMapping: {} };
    }
    const { statusCode, data } = await invokeController(deleteMasterItem, {
      params: { id: targetId },
      query: op.masterType ? { type: op.masterType } : {},
      body: op.masterType ? { type: op.masterType } : {},
      doctor,
    });
    return { ok: Boolean(data?.success) || statusCode === 404, statusCode, data, idMapping: {} };
  },
};

// @desc    Keyset-paginated fast visit bootstrap for storing all 10,000+ visits in IndexedDB
// @route   GET /api/sync/bootstrap-visits
// @access  Private
export const bootstrapVisitsForOffline = async (req, res) => {
  try {
    const pageLimit = Math.min(1000, Math.max(50, parseInt(req.query.limit, 10) || 500));
    const cursorId = String(req.query.cursorId || '').trim();
    const query =
      cursorId && mongoose.isValidObjectId(cursorId)
        ? { _id: { $lt: new mongoose.Types.ObjectId(cursorId) } }
        : {};

    const [totalCount, visits] = await Promise.all([
      !cursorId ? Visit.estimatedDocumentCount() : Promise.resolve(null),
      Visit.find(query)
        .select(
          'patientId patientRef familyRef visitDate createdAt updatedAt isEdited editedAt complaintList ipdDetails treatments prescriptions bp sugar other reference charge received due investigationList labReportId dietary'
        )
        .sort({ _id: -1 })
        .limit(pageLimit)
        .lean(),
    ]);

    const patientIds = [...new Set(visits.map((v) => v.patientId).filter(Boolean))];
    const labReportIds = [...new Set(visits.map((v) => v.labReportId).filter(Boolean))];

    const [patients, labReports] = await Promise.all([
      patientIds.length > 0
        ? Patient.find({ patientId: { $in: patientIds } })
            .select('patientId familyId name age dob ageRecordedAt phone allergies totalDue createdAt')
            .lean()
        : Promise.resolve([]),
      labReportIds.length > 0
        ? LabReport.find({ _id: { $in: labReportIds } }).lean()
        : Promise.resolve([]),
    ]);

    const patMap = new Map();
    for (const p of patients) patMap.set(p.patientId, p);
    const labMap = new Map();
    for (const r of labReports) labMap.set(String(r._id), r);

    const enriched = visits.map((v) => {
      const pat = patMap.get(v.patientId);
      const derivedComplaint = (v.complaintList || []).filter(Boolean).join(', ');
      const derivedInvestigation = (v.investigationList || [])
        .map((i) => (typeof i === 'string' ? i : i?.reportType || ''))
        .filter(Boolean)
        .join(', ');

      return {
        ...v,
        patientName: pat?.name || 'Patient',
        age: pat?.age || '',
        dob: pat?.dob || '',
        ageRecordedAt: pat?.ageRecordedAt || pat?.createdAt || null,
        phone: pat?.phone || '',
        familyId: pat?.familyId || '',
        complaint: derivedComplaint,
        investigation: derivedInvestigation,
        labReport: v.labReportId ? labMap.get(String(v.labReportId)) || null : null,
        allergies: Array.isArray(pat?.allergies) ? pat.allergies : [],
        patientTotalDue: pat !== undefined ? Number(pat.totalDue || 0) : null,
      };
    });

    const lastVisit = visits.length > 0 ? visits[visits.length - 1] : null;
    return res.status(200).json({
      success: true,
      count: enriched.length,
      ...(totalCount !== null ? { totalCount } : {}),
      nextCursor: lastVisit ? String(lastVisit._id) : null,
      hasMore: visits.length === pageLimit,
      visits: enriched,
    });
  } catch (error) {
    console.error('Bootstrap visits sync error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to load visits for offline storage.',
      error: error.message,
    });
  }
};

// @desc    Replay ordered offline operations idempotently while preserving relationships
// @route   POST /api/sync/offline-batch
// @access  Private
export const syncOfflineBatch = async (req, res) => {
  try {
    const { operations } = req.body || {};
    if (!Array.isArray(operations)) {
      return res.status(400).json({
        success: false,
        message: 'operations array is required.',
      });
    }

    const idMap = emptyIdMapping();
    const results = [];

    for (const op of operations) {
      const clientSyncId = String(op?.clientSyncId || '').trim();
      const opType = String(op?.opType || '').trim();

      if (!clientSyncId || !opType) {
        results.push({
          clientSyncId,
          opType,
          status: 'error',
          message: 'Missing clientSyncId or opType',
        });
        continue;
      }

      const existing = await SyncRecord.findOne({ clientSyncId }).lean();
      if (existing) {
        mergeIdMapping(idMap, existing.idMapping);
        results.push({
          clientSyncId,
          opType,
          status: 'already_synced',
          data: existing.result,
          idMapping: existing.idMapping,
        });
        continue;
      }

      const executor = OP_EXECUTORS[opType];
      if (!executor) {
        results.push({
          clientSyncId,
          opType,
          status: 'error',
          message: `Unsupported operation type: ${opType}`,
        });
        continue;
      }

      try {
        const outcome = await executor(op, idMap, req.doctor);
        if (outcome.ok) {
          mergeIdMapping(idMap, outcome.idMapping);
          await SyncRecord.create({
            clientSyncId,
            opType,
            doctorId: req.doctor?._id || null,
            idMapping: outcome.idMapping,
            result: outcome.data,
          });
          results.push({
            clientSyncId,
            opType,
            status: 'synced',
            data: outcome.data,
            idMapping: outcome.idMapping,
          });
        } else {
          results.push({
            clientSyncId,
            opType,
            status: 'error',
            statusCode: outcome.statusCode,
            message: outcome.data?.message || 'Operation failed during sync',
          });
        }
      } catch (opErr) {
        results.push({
          clientSyncId,
          opType,
          status: 'error',
          message: opErr.message || 'Unexpected error during sync',
        });
      }
    }

    return res.status(200).json({
      success: true,
      results,
      idMap,
    });
  } catch (error) {
    console.error('Offline batch sync error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to process offline sync batch',
      error: error.message,
    });
  }
};
