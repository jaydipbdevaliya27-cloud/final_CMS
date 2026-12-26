import axios from 'axios';
import { isNetworkOrOfflineError } from '../utils/offlineAuth.js';
import { emitRealtimeDataChange } from '../utils/realtimeSync.js';

// Support both single-origin ('/api') and separate-service deployment (e.g. VITE_API_URL=https://my-backend.onrender.com/api)
const baseURL = import.meta.env?.VITE_API_URL || '/api';

const api = axios.create({
  baseURL,
  withCredentials: true, // Ensures cookies are automatically included with requests
  headers: {
    'Content-Type': 'application/json',
  },
});

let offlineStorePromise = null;
const getOfflineStore = () => {
  if (!offlineStorePromise) {
    offlineStorePromise = import('../utils/offlineStore');
  }
  return offlineStorePromise;
};

let patientCachePromise = null;
const getPatientCacheModule = () => {
  if (!patientCachePromise) {
    patientCachePromise = import('../utils/patientCache');
  }
  return patientCachePromise;
};

/**
 * Shared wrapper: tries online API call when connected, runs onOnlineSuccess to keep
 * offline cache warm, and seamlessly falls back to local IndexedDB/RAM when offline.
 */
const withOfflineFallback = async (onlineCall, offlineCall, onOnlineSuccess = null, mutationMeta = null) => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const store = await getOfflineStore();
    const res = await offlineCall(store);
    if (mutationMeta && res?.success) {
      emitRealtimeDataChange(mutationMeta.entity, mutationMeta.action, { offline: true });
    }
    return res;
  }
  try {
    const data = await onlineCall();
    if (onOnlineSuccess && data) {
      await Promise.resolve(onOnlineSuccess(data, await getOfflineStore())).catch(() => { });
    }
    if (mutationMeta && data?.success) {
      emitRealtimeDataChange(mutationMeta.entity, mutationMeta.action, { offline: false });
    }
    return data;
  } catch (err) {
    if (isNetworkOrOfflineError(err)) {
      const store = await getOfflineStore();
      const res = await offlineCall(store);
      if (mutationMeta && res?.success) {
        emitRealtimeDataChange(mutationMeta.entity, mutationMeta.action, { offline: true });
      }
      return res;
    }
    throw err;
  }
};

export const authAPI = {
  login: async ({ username, password }) => {
    const response = await api.post('/auth/login', { username, password });
    return response.data;
  },
  getProfile: async () => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const err = new Error('Offline');
      err.offline = true;
      throw err;
    }
    const response = await api.get('/auth/me', { timeout: 3500 });
    return response.data;
  },
  updateProfile: async (profileData) => {
    const response = await api.put('/auth/profile', profileData);
    return response.data;
  },
  changeCredentials: async ({ currentPassword, newUsername, newPassword }) => {
    const response = await api.put('/auth/change-credentials', {
      currentPassword,
      newUsername,
      newPassword,
    });
    return response.data;
  },
  getSecurityQuestion: async (username) => {
    const response = await api.get(`/auth/forgot-password/question/${encodeURIComponent(username)}`);
    return response.data;
  },
  verifySecurityAnswer: async ({ username, securityAnswer }) => {
    const response = await api.post('/auth/forgot-password/verify', {
      username,
      securityAnswer,
    });
    return response.data;
  },
  resetPassword: async ({ username, resetToken, newPassword }) => {
    const response = await api.post('/auth/forgot-password/reset', {
      username,
      resetToken,
      newPassword,
    });
    return response.data;
  },
  logout: async () => {
    const response = await api.post('/auth/logout');
    return response.data;
  },
  verifyPassword: async (password) => {
    const response = await api.post('/auth/verify-password', { password });
    return response.data;
  },
};

export const universalSearchAPI = {
  search: async (query = '') => {
    const response = await api.get('/universal-search', {
      params: { q: (query || '').trim() },
    });
    return response.data;
  },
};

export const familyAPI = {
  getNextId: () =>
    withOfflineFallback(
      async () => (await api.get('/families/next-id')).data,
      (s) => s.offlineGetNextFamilyId()
    ),
  registerHead: (data) =>
    withOfflineFallback(
      async () => (await api.post('/families', data)).data,
      (s) => s.offlineRegisterFamilyHead(data),
      async (res, s) => {
        if (res?.success && res.family) {
          await s.cacheFamiliesList([{ ...res.family, members: res.patient ? [res.patient] : [] }]);
        }
        if (res?.success && res.patient) {
          const pc = await getPatientCacheModule();
          pc.updateCachedPatient({ ...res.patient, family: res.family });
        }
      },
      { entity: 'family', action: 'create' }
    ),
  getAll: (search = '', limit = 50) =>
    withOfflineFallback(
      async () =>
        (
          await api.get('/families', {
            params: { search: (search || '').trim(), ...(limit ? { limit } : {}) },
          })
        ).data,
      (s) => s.offlineGetFamilies(search),
      async (res, s) => {
        if (res?.success && Array.isArray(res.data) && !search) {
          await s.cacheFamiliesList(res.data, limit >= 500);
        }
      }
    ),
  getById: (familyId) =>
    withOfflineFallback(
      async () => (await api.get(`/families/${familyId}`)).data,
      (s) => s.offlineGetFamilyById(familyId),
      async (res, s) => {
        if (res?.success && res.family) {
          await s.cacheFamiliesList([{ ...res.family, members: res.members || [] }]);
        }
      }
    ),
  update: (familyId, data) =>
    withOfflineFallback(
      async () => (await api.put(`/families/${familyId}`, data)).data,
      (s) => s.offlineUpdateFamily(familyId, data),
      async (res, s) => {
        if (res?.success && res.family) {
          await s.cacheFamiliesList([res.family]);
        }
      },
      { entity: 'family', action: 'update' }
    ),
  delete: (familyId) =>
    withOfflineFallback(
      async () => (await api.delete(`/families/${familyId}`)).data,
      (s) => s.offlineDeleteFamily(familyId),
      async (res) => {
        if (res?.success) {
          const pc = await getPatientCacheModule();
          pc.removeCachedFamily(familyId);
        }
      },
      { entity: 'family', action: 'delete' }
    ),
};

export const masterDataAPI = {
  getItems: (type = '', search = '', page = 1, limit = 50) =>
    withOfflineFallback(
      async () =>
        (
          await api.get('/master-data', {
            params: {
              type,
              search: (search || '').trim(),
              page,
              limit,
            },
          })
        ).data,
      (s) => s.offlineGetMasterItems(type, search, page, limit),
      async (res, s) => {
        if (res?.success && Array.isArray(res.data) && type && !search && page === 1 && limit >= 500) {
          await s.cacheMasterItems(type, res.data);
        }
      }
    ),
  addItem: (data) =>
    withOfflineFallback(
      async () => (await api.post('/master-data', data)).data,
      (s) => s.offlineAddMasterItem(data),
      async (res, s) => {
        if (res?.success && res.data && data?.type) {
          const existing = await s.getCachedMasterItems(data.type);
          const next = [res.data, ...existing.filter((i) => String(i._id) !== String(res.data._id))];
          await s.cacheMasterItems(data.type, next);
        }
      },
      { entity: 'masterData', action: 'create' }
    ),
  updateItem: (id, data) =>
    withOfflineFallback(
      async () => (await api.put(`/master-data/${id}`, data)).data,
      (s) => s.offlineUpdateMasterItem(id, data),
      async (res, s) => {
        const type = data?.type || res?.data?.type;
        if (res?.success && res.data && type) {
          const existing = await s.getCachedMasterItems(type);
          const next = existing.map((i) => (String(i._id) === String(id) ? res.data : i));
          await s.cacheMasterItems(type, next);
        }
      },
      { entity: 'masterData', action: 'update' }
    ),
  deleteItem: (id, type = '') =>
    withOfflineFallback(
      async () =>
        (
          await api.delete(`/master-data/${id}`, {
            params: type ? { type } : {},
          })
        ).data,
      (s) => s.offlineDeleteMasterItem(id, type),
      async (res, s) => {
        if (res?.success && type) {
          const existing = await s.getCachedMasterItems(type);
          const next = existing.filter((i) => String(i._id) !== String(id));
          await s.cacheMasterItems(type, next);
        }
      },
      { entity: 'masterData', action: 'delete' }
    ),
};

export const patientAPI = {
  addMember: (data) =>
    withOfflineFallback(
      async () => (await api.post('/patients', data)).data,
      (s) => s.offlineAddPatientMember(data),
      async (res) => {
        if (res?.success && res.patient) {
          const pc = await getPatientCacheModule();
          pc.updateCachedPatient({ ...res.patient, family: res.family || null });
        }
      },
      { entity: 'patient', action: 'create' }
    ),
  getAll: (search = '', familyId = '') =>
    withOfflineFallback(
      async () =>
        (
          await api.get('/patients', {
            params: { search: (search || '').trim(), familyId: (familyId || '').trim() },
          })
        ).data,
      (s) => s.offlineGetPatients(search, familyId)
    ),
  getById: (id) =>
    withOfflineFallback(
      async () => (await api.get(`/patients/${id}`)).data,
      (s) => s.offlineGetPatientById(id),
      async (res) => {
        if (res?.success && res.patient) {
          const pc = await getPatientCacheModule();
          pc.updateCachedPatient({ ...res.patient, family: res.family || null });
        }
      }
    ),
  update: (id, data) =>
    withOfflineFallback(
      async () => (await api.put(`/patients/${id}`, data)).data,
      (s) => s.offlineUpdatePatient(id, data),
      async (res) => {
        if (res?.success && res.patient) {
          const pc = await getPatientCacheModule();
          pc.updateCachedPatient({
            ...res.patient,
            ...(res.family !== undefined ? { family: res.family } : {}),
          });
        }
      },
      { entity: 'patient', action: 'update' }
    ),
  delete: (id) =>
    withOfflineFallback(
      async () => (await api.delete(`/patients/${id}`)).data,
      (s) => s.offlineDeletePatient(id),
      async (res) => {
        if (res?.success) {
          const pc = await getPatientCacheModule();
          pc.removeCachedPatient(id, id);
        }
      },
      { entity: 'patient', action: 'delete' }
    ),
  merge: async (primaryPatientId, duplicatePatientId) => {
    const response = await api.post('/patients/merge', {
      primaryPatientId,
      duplicatePatientId,
    });
    return response.data;
  },
};

export const visitAPI = {
  create: (data) =>
    withOfflineFallback(
      async () => (await api.post('/visits', data)).data,
      (s) => s.offlineCreateVisit(data),
      async (res, s) => {
        if (res?.success && res.visit) {
          await s.cacheVisitsList([res.visit]);
          await s.applyOnlineDueResponse(res, data?.patientId, data?.familyId);
        }
      },
      { entity: 'visit', action: 'create' }
    ),
  getRecent: (params = {}) =>
    withOfflineFallback(
      async () => (await api.get('/visits/recent', { params })).data,
      (s) => s.offlineGetRecentVisits(params),
      async (res, s) => {
        const list = res?.visits || res?.data;
        // Merge fetched page into IndexedDB without wiping existing 10,000+ cached visits
        if (res?.success && Array.isArray(list) && !params.search && (!params.period || params.period === 'all')) {
          await s.cacheVisitsList(list, false);
        }
      }
    ),
  fetchRecentPageDirect: async (params = {}) => {
    const response = await api.get('/visits/recent', { params, timeout: 45000 });
    return response.data;
  },
  fetchBootstrapVisitsPage: async (params = {}) => {
    const response = await api.get('/sync/bootstrap-visits', { params, timeout: 60000 });
    return response.data;
  },
  collectDue: (data) =>
    withOfflineFallback(
      async () => (await api.post('/visits/collect-due', data)).data,
      (s) => s.offlineCollectDue(data),
      async (res, s) => {
        if (res?.success) {
          if (res.visit) await s.cacheVisitsList([res.visit]);
          await s.applyOnlineDueResponse(res, data?.patientId, data?.familyId);
        }
      },
      { entity: 'visit', action: 'update' }
    ),
  getByPatient: (patientId, params = {}) =>
    withOfflineFallback(
      async () => (await api.get('/visits', { params: { patientId, ...params } })).data,
      (s) => s.offlineGetVisits({ patientId }),
      async (res, s) => {
        if (res?.success && Array.isArray(res.data)) {
          await s.cacheVisitsList(res.data);
        }
      }
    ),
  getByFamily: (familyId) =>
    withOfflineFallback(
      async () => (await api.get('/visits', { params: { familyId } })).data,
      (s) => s.offlineGetVisits({ familyId }),
      async (res, s) => {
        if (res?.success && Array.isArray(res.data)) {
          await s.cacheVisitsList(res.data);
        }
      }
    ),
  update: (id, data) =>
    withOfflineFallback(
      async () => (await api.put(`/visits/${id}`, data)).data,
      (s) => s.offlineUpdateVisit(id, data),
      async (res, s) => {
        if (res?.success && res.visit) {
          await s.cacheVisitsList([res.visit]);
          await s.applyOnlineDueResponse(res, data?.patientId, data?.familyId);
        }
      },
      { entity: 'visit', action: 'update' }
    ),
  delete: (id) =>
    withOfflineFallback(
      async () => (await api.delete(`/visits/${id}`)).data,
      (s) => s.offlineDeleteVisit(id, null),
      async (res, s) => {
        if (res?.success) {
          await s.removeCachedVisitById(id);
          await s.applyOnlineDueResponse(res);
        }
      },
      { entity: 'visit', action: 'delete' }
    ),
  deleteWithPassword: (id, password) =>
    withOfflineFallback(
      async () => (await api.delete(`/visits/${id}`, { data: { password } })).data,
      (s) => s.offlineDeleteVisit(id, password),
      async (res, s) => {
        if (res?.success) {
          await s.removeCachedVisitById(id);
          await s.applyOnlineDueResponse(res);
        }
      },
      { entity: 'visit', action: 'delete' }
    ),
};

export const syncAPI = {
  sendOfflineBatch: async (operations = []) => {
    const response = await api.post('/sync/offline-batch', { operations }, { timeout: 60000 });
    return response.data;
  },
};

export const reportAPI = {
  getDashboardSummary: (params = {}) =>
    withOfflineFallback(
      async () => (await api.get('/reports/dashboard-summary', { params })).data,
      (s) => s.offlineGetDashboardSummary(params)
    ),
  getAreaWise: async (params = {}) => {
    const response = await api.get('/reports/area-wise', { params });
    return response.data;
  },
  getRefDoctor: async (params = {}) => {
    const response = await api.get('/reports/ref-doctor', { params });
    return response.data;
  },
  getPatientHistory: async (params = {}) => {
    const response = await api.get('/reports/patient-history', { params });
    return response.data;
  },
  getDailyCollections: (params = {}) =>
    withOfflineFallback(
      async () => (await api.get('/reports/daily-collections', { params })).data,
      (s) => s.offlineGetDailyCollectionsReport(params)
    ),
  getMonthlyIncome: (params = {}) =>
    withOfflineFallback(
      async () => (await api.get('/reports/monthly-income', { params })).data,
      (s) => s.offlineGetMonthlyIncomeReport(params)
    ),
  getDues: (params = {}) =>
    withOfflineFallback(
      async () => (await api.get('/reports/dues', { params })).data,
      (s) => s.offlineGetDueReport(params)
    ),
};

export const certificateAPI = {
  getNextId: async () => {
    const response = await api.get('/certificates/next-id');
    return response.data;
  },
  getTemplates: async () => {
    const response = await api.get('/certificates/templates');
    return response.data;
  },
  createTemplate: async (data) => {
    const response = await api.post('/certificates/templates', data);
    if (response.data?.success) emitRealtimeDataChange('certificate', 'create');
    return response.data;
  },
  deleteTemplate: async (idOrKey) => {
    const response = await api.delete(`/certificates/templates/${encodeURIComponent(idOrKey)}`);
    if (response.data?.success) emitRealtimeDataChange('certificate', 'delete');
    return response.data;
  },
  getAll: async (search = '', page = 1, limit = 10) => {
    const response = await api.get('/certificates', {
      params: { search: (search || '').trim(), page, limit },
    });
    return response.data;
  },
  issue: async (data) => {
    const response = await api.post('/certificates', data);
    if (response.data?.success) emitRealtimeDataChange('certificate', 'create');
    return response.data;
  },
  verify: async (certId) => {
    const response = await api.get(`/certificates/verify/${certId}`);
    return response.data;
  },
  delete: async (id) => {
    const response = await api.delete(`/certificates/${id}`);
    if (response.data?.success) emitRealtimeDataChange('certificate', 'delete');
    return response.data;
  },
};

export const labReportAPI = {
  create: async (data) => {
    const response = await api.post('/lab-reports', data);
    if (response.data?.success) emitRealtimeDataChange('labReport', 'create');
    return response.data;
  },
  getAll: async (params = {}) => {
    const response = await api.get('/lab-reports', { params });
    return response.data;
  },
  getById: async (id) => {
    const response = await api.get(`/lab-reports/${id}`);
    return response.data;
  },
  update: async (id, data) => {
    const response = await api.put(`/lab-reports/${id}`, data);
    if (response.data?.success) emitRealtimeDataChange('labReport', 'update');
    return response.data;
  },
  delete: async (id) => {
    const response = await api.delete(`/lab-reports/${id}`);
    if (response.data?.success) emitRealtimeDataChange('labReport', 'delete');
    return response.data;
  },
};

export const expenseAPI = {
  getAll: (params = {}) =>
    withOfflineFallback(
      async () => (await api.get('/expenses', { params })).data,
      (s) => s.offlineGetExpenses(params),
      async (res, s) => {
        if (
          res?.success &&
          Array.isArray(res.expenses) &&
          (!params.period || params.period === 'all') &&
          !params.companyName &&
          !params.from &&
          !params.to &&
          !params.search
        ) {
          await s.cacheExpensesList(res.expenses, (params.limit || 0) >= 5000);
        }
      }
    ),
  getSummary: () =>
    withOfflineFallback(
      async () => (await api.get('/expenses/summary')).data,
      (s) => s.offlineGetExpenseSummary()
    ),
  create: (data) =>
    withOfflineFallback(
      async () => (await api.post('/expenses', data)).data,
      (s) => s.offlineCreateExpense(data),
      async (res, s) => {
        if (res?.success && res.expense) {
          await s.cacheExpensesList([res.expense]);
        }
      },
      { entity: 'expense', action: 'create' }
    ),
  update: (id, data) =>
    withOfflineFallback(
      async () => (await api.put(`/expenses/${id}`, data)).data,
      (s) => s.offlineUpdateExpense(id, data),
      async (res, s) => {
        if (res?.success && res.expense) {
          await s.cacheExpensesList([res.expense]);
        }
      },
      { entity: 'expense', action: 'update' }
    ),
  delete: (id) =>
    withOfflineFallback(
      async () => (await api.delete(`/expenses/${id}`)).data,
      (s) => s.offlineDeleteExpense(id),
      null,
      { entity: 'expense', action: 'delete' }
    ),
};

export const cutAPI = {
  getAll: (params = {}) =>
    withOfflineFallback(
      async () => (await api.get('/cuts', { params })).data,
      (s) => s.offlineGetCuts(params),
      async (res, s) => {
        if (
          res?.success &&
          Array.isArray(res.cuts) &&
          (!params.period || params.period === 'all') &&
          !params.centerName &&
          !params.from &&
          !params.to &&
          !params.search
        ) {
          await s.cacheCutsList(res.cuts, (params.limit || 0) >= 5000);
        }
      }
    ),
  getSummary: () =>
    withOfflineFallback(
      async () => (await api.get('/cuts/summary')).data,
      (s) => s.offlineGetCutSummary()
    ),
  create: (data) =>
    withOfflineFallback(
      async () => (await api.post('/cuts', data)).data,
      (s) => s.offlineCreateCut(data),
      async (res, s) => {
        if (res?.success && res.cut) {
          await s.cacheCutsList([res.cut]);
        }
      },
      { entity: 'cut', action: 'create' }
    ),
  update: (id, data) =>
    withOfflineFallback(
      async () => (await api.put(`/cuts/${id}`, data)).data,
      (s) => s.offlineUpdateCut(id, data),
      async (res, s) => {
        if (res?.success && res.cut) {
          await s.cacheCutsList([res.cut]);
        }
      },
      { entity: 'cut', action: 'update' }
    ),
  delete: (id) =>
    withOfflineFallback(
      async () => (await api.delete(`/cuts/${id}`)).data,
      (s) => s.offlineDeleteCut(id),
      null,
      { entity: 'cut', action: 'delete' }
    ),
};

export const migrationAPI = {
  getStatus: async () => {
    const response = await api.get('/migration/status');
    return response.data;
  },
  importSqlite: async (file) => {
    const formData = new FormData();
    formData.append('file', file);
    const response = await api.post('/migration/import-sqlite', formData, {
      headers: { 'Content-Type': undefined },
      timeout: 300000, // 5 min for large DB imports
    });
    return response.data;
  },
  exportSqlite: async () => {
    const response = await api.get('/migration/export-sqlite', {
      responseType: 'blob',
      timeout: 300000,
    });
    return response;
  },
};

export const whatsappAPI = {
  stageClipboard: async ({ fileBlob, fileName }) => {
    const formData = new FormData();
    formData.append('fileName', fileName || 'Prescription.pdf');
    formData.append('file', fileBlob, fileName || 'Prescription.pdf');
    const response = await fetch(`${baseURL}/whatsapp/stage-clipboard`, {
      method: 'POST',
      credentials: 'include',
      body: formData,
    });
    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      throw new Error(errData?.message || `Clipboard stage failed (${response.status})`);
    }
    return response.json();
  },
};

export default api;
