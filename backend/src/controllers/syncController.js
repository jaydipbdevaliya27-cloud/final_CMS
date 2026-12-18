import SyncRecord from '../models/SyncRecord.js';
import Family from '../models/Family.js';
import { registerFamilyHead, updateFamily } from './familyController.js';
import { addPatientMember, updatePatient } from './patientController.js';
import { recordVisit, updateVisit, collectDue } from './visitController.js';

/**
 * Invoke an Express controller handler in-process so offline sync reuses
 * all existing validation, ID generation, dues recalculation, and master-data logic.
 */
const invokeController = (handler, { body = {}, params = {}, doctor = null }) =>
  new Promise((resolve, reject) => {
    let statusCode = 200;
    const req = { body, params, query: {}, doctor };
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

  // Fallback: check prior SyncRecords if this temp ID was synced in an earlier batch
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

const resolveFamilyRef = async (rawFamilyId, idMap) => {
  if (!isTempId(rawFamilyId, 'OFF-FAM-')) return rawFamilyId;
  const mapped = await resolveIdFromMap(rawFamilyId, 'OFF-FAM-', 'families', idMap);
  return mapped?.familyId || rawFamilyId;
};

const resolvePatientRef = async (rawPatientId, idMap) => {
  if (!isTempId(rawPatientId, 'OFF-PAT-')) return rawPatientId;
  const mapped = await resolveIdFromMap(rawPatientId, 'OFF-PAT-', 'patients', idMap);
  return mapped?.patientId || rawPatientId;
};

const resolveVisitRef = async (rawVisitId, idMap) => {
  if (!isTempId(rawVisitId, 'OFF-VIS-')) return rawVisitId;
  const mapped = await resolveIdFromMap(rawVisitId, 'OFF-VIS-', 'visits', idMap);
  return mapped?._id || rawVisitId;
};

const mergeIdMapping = (target, addition) => {
  for (const bucket of ['families', 'patients', 'visits']) {
    if (addition?.[bucket]) {
      Object.assign(target[bucket], addition[bucket]);
    }
  }
};

const OP_EXECUTORS = {
  CREATE_FAMILY: async (op, idMap, doctor) => {
    const { payload = {}, clientFamilyId, clientHeadPatientId } = op;
    const { statusCode, data } = await invokeController(registerFamilyHead, {
      body: payload,
      doctor,
    });

    const idMapping = { families: {}, patients: {}, visits: {} };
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

    // If family head already existed on server, map to existing family so child members/visits can still link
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
    const familyId = await resolveFamilyRef(op.targetId || op.payload?.familyId, idMap);
    const { statusCode, data } = await invokeController(updateFamily, {
      params: { familyId },
      body: op.payload || {},
      doctor,
    });
    return { ok: Boolean(data?.success), statusCode, data, idMapping: {} };
  },

  CREATE_PATIENT: async (op, idMap, doctor) => {
    const { payload = {}, clientPatientId } = op;
    const resolvedFamilyId = await resolveFamilyRef(payload.familyId, idMap);
    const { statusCode, data } = await invokeController(addPatientMember, {
      body: { ...payload, familyId: resolvedFamilyId },
      doctor,
    });

    const idMapping = { families: {}, patients: {}, visits: {} };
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
    const targetId = await resolvePatientRef(op.targetId || payload.patientId || payload._id, idMap);
    if (payload.familyId) {
      payload.familyId = await resolveFamilyRef(payload.familyId, idMap);
    }
    const { statusCode, data } = await invokeController(updatePatient, {
      params: { id: targetId },
      body: payload,
      doctor,
    });
    return { ok: Boolean(data?.success), statusCode, data, idMapping: {} };
  },

  CREATE_VISIT: async (op, idMap, doctor) => {
    const { payload = {}, clientVisitId, clientPatientId, clientFamilyId } = op;
    const resolvedPatientId = await resolvePatientRef(payload.patientId, idMap);
    const resolvedFamilyId = await resolveFamilyRef(payload.familyId, idMap);

    const { statusCode, data } = await invokeController(recordVisit, {
      body: {
        ...payload,
        patientId: resolvedPatientId,
        familyId: resolvedFamilyId,
      },
      doctor,
    });

    const idMapping = { families: {}, patients: {}, visits: {} };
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
    const targetId = await resolveVisitRef(op.targetId || op.payload?._id, idMap);
    const payload = { ...(op.payload || {}) };
    if (payload.patientId) {
      payload.patientId = await resolvePatientRef(payload.patientId, idMap);
    }
    if (payload.familyId) {
      payload.familyId = await resolveFamilyRef(payload.familyId, idMap);
    }
    const { statusCode, data } = await invokeController(updateVisit, {
      params: { id: targetId },
      body: payload,
      doctor,
    });
    return { ok: Boolean(data?.success), statusCode, data, idMapping: {} };
  },

  COLLECT_DUE: async (op, idMap, doctor) => {
    const payload = { ...(op.payload || {}) };
    if (payload.patientId) {
      payload.patientId = await resolvePatientRef(payload.patientId, idMap);
    }
    if (payload.familyId) {
      payload.familyId = await resolveFamilyRef(payload.familyId, idMap);
    }
    const { statusCode, data } = await invokeController(collectDue, {
      body: payload,
      doctor,
    });
    return { ok: Boolean(data?.success), statusCode, data, idMapping: {} };
  },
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

    const idMap = { families: {}, patients: {}, visits: {} };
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

      // Idempotency: return prior result if already synced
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
