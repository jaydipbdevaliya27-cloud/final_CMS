import axios from 'axios';
import { isNetworkOrOfflineError } from '../utils/offlineAuth.js';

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
const withOfflineFallback = async (onlineCall, offlineCall, onOnlineSuccess = null) => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const store = await getOfflineStore();
    return offlineCall(store);
  }
  try {
    const data = await onlineCall();
    if (onOnlineSuccess && data) {
      Promise.resolve(onOnlineSuccess(data, await getOfflineStore())).catch(() => { });
    }
    return data;
  } catch (err) {
    if (isNetworkOrOfflineError(err)) {
      const store = await getOfflineStore();
      return offlineCall(store);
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
    const response = await api.get('/auth/me');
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
      }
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
      }
    ),
  delete: async (familyId) => {
    const response = await api.delete(`/families/${familyId}`);
    return response.data;
  },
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
      (s) => s.offlineGetMasterItems(type, search),
      async (res, s) => {
        if (res?.success && Array.isArray(res.data) && type && !search && page === 1 && limit >= 500) {
          await s.cacheMasterItems(type, res.data);
        }
      }
    ),
  addItem: async (data) => {
    const response = await api.post('/master-data', data);
    return response.data;
  },
  updateItem: async (id, data) => {
    const response = await api.put(`/master-data/${id}`, data);
    return response.data;
  },
  deleteItem: async (id, type = '') => {
    const response = await api.delete(`/master-data/${id}`, {
      params: type ? { type } : {},
    });
    return response.data;
  },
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
      }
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
          pc.updateCachedPatient(res.patient);
        }
      }
    ),
  delete: async (id) => {
    const response = await api.delete(`/patients/${id}`);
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
        }
      }
    ),
  getRecent: (params = {}) =>
    withOfflineFallback(
      async () => (await api.get('/visits/recent', { params })).data,
      (s) => s.offlineGetRecentVisits(params),
      async (res, s) => {
        if (res?.success && Array.isArray(res.data) && !params.search && (!params.page || params.page === 1)) {
          await s.cacheVisitsList(res.data, (params.limit || 0) >= 250);
        }
      }
    ),
  collectDue: async (data) => {
    const response = await api.post('/visits/collect-due', data);
    return response.data;
  },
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
        }
      }
    ),
  delete: async (id) => {
    const response = await api.delete(`/visits/${id}`);
    return response.data;
  },
  deleteWithPassword: async (id, password) => {
    const response = await api.delete(`/visits/${id}`, {
      data: { password },
    });
    return response.data;
  },
};

export const syncAPI = {
  sendOfflineBatch: async (operations = []) => {
    const response = await api.post('/sync/offline-batch', { operations }, { timeout: 60000 });
    return response.data;
  },
};

export const reportAPI = {
  getDashboardSummary: async (params = {}) => {
    const response = await api.get('/reports/dashboard-summary', { params });
    return response.data;
  },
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
  getDailyCollections: async (params = {}) => {
    const response = await api.get('/reports/daily-collections', { params });
    return response.data;
  },
  getMonthlyIncome: async (params = {}) => {
    const response = await api.get('/reports/monthly-income', { params });
    return response.data;
  },
  getDues: async (params = {}) => {
    const response = await api.get('/reports/dues', { params });
    return response.data;
  },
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
    return response.data;
  },
  deleteTemplate: async (idOrKey) => {
    const response = await api.delete(`/certificates/templates/${encodeURIComponent(idOrKey)}`);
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
    return response.data;
  },
  verify: async (certId) => {
    const response = await api.get(`/certificates/verify/${certId}`);
    return response.data;
  },
  delete: async (id) => {
    const response = await api.delete(`/certificates/${id}`);
    return response.data;
  },
};

export const labReportAPI = {
  create: async (data) => {
    const response = await api.post('/lab-reports', data);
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
    return response.data;
  },
  delete: async (id) => {
    const response = await api.delete(`/lab-reports/${id}`);
    return response.data;
  },
};

export const expenseAPI = {
  getAll: async (params = {}) => {
    const response = await api.get('/expenses', { params });
    return response.data;
  },
  getSummary: async () => {
    const response = await api.get('/expenses/summary');
    return response.data;
  },
  create: async (data) => {
    const response = await api.post('/expenses', data);
    return response.data;
  },
  update: async (id, data) => {
    const response = await api.put(`/expenses/${id}`, data);
    return response.data;
  },
  delete: async (id) => {
    const response = await api.delete(`/expenses/${id}`);
    return response.data;
  },
};

export const cutAPI = {
  getAll: async (params = {}) => {
    const response = await api.get('/cuts', { params });
    return response.data;
  },
  getSummary: async () => {
    const response = await api.get('/cuts/summary');
    return response.data;
  },
  create: async (data) => {
    const response = await api.post('/cuts', data);
    return response.data;
  },
  update: async (id, data) => {
    const response = await api.put(`/cuts/${id}`, data);
    return response.data;
  },
  delete: async (id) => {
    const response = await api.delete(`/cuts/${id}`);
    return response.data;
  },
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
      headers: { 'Content-Type': 'multipart/form-data' },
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

export default api;
