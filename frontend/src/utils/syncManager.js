import { familyAPI, visitAPI, cutAPI, expenseAPI, syncAPI, authAPI } from '../services/api';
import { preloadPatients } from './patientCache';
import { preloadMasterData, invalidateMasterCache } from '../components/common/MasterDataInput';
import {
  ensureOfflineHydrated,
  cacheFamiliesList,
  cacheVisitsList,
  cacheCutsList,
  cacheExpensesList,
  syncPendingQueue,
  getPendingSyncCount,
} from './offlineStore';
import { isNetworkOrOfflineError } from './offlineAuth';
import { emitRealtimeDataChange } from './realtimeSync';

const MASTER_CATEGORIES = [
  'medicine',
  'complaint',
  'investigation',
  'dietary',
  'allergy',
  'navigation',
  'area',
  'ipd',
  'sos',
  'lab_name',
  'cut_company',
  'expense_company',
];

let activeSyncPromise = null;

const warmAllCollections = async (forcePatients = false) => {
  await Promise.allSettled([
    preloadPatients(forcePatients).catch(() => []),
    familyAPI
      .getAll('', 2000)
      .then((res) => {
        if (res?.success && Array.isArray(res.data) && !res.offline) {
          return cacheFamiliesList(res.data, true);
        }
      })
      .catch(() => { }),
    visitAPI
      .getRecent({ limit: 400, page: 1 })
      .then((res) => {
        const list = res?.visits || res?.data;
        if (res?.success && Array.isArray(list) && !res.offline) {
          return cacheVisitsList(list, true);
        }
      })
      .catch(() => { }),
    cutAPI
      .getAll({ limit: 500 })
      .then((res) => {
        if (res?.success && Array.isArray(res.cuts) && !res.offline) {
          return cacheCutsList(res.cuts, true);
        }
      })
      .catch(() => { }),
    expenseAPI
      .getAll({ limit: 500 })
      .then((res) => {
        if (res?.success && Array.isArray(res.expenses) && !res.offline) {
          return cacheExpensesList(res.expenses, true);
        }
      })
      .catch(() => { }),
    ...MASTER_CATEGORIES.map((cat) => preloadMasterData(cat).catch(() => [])),
  ]);
};

/**
 * Refresh RAM + IndexedDB caches from live MongoDB data.
 */
export const refreshAllFromServer = async () => {
  await ensureOfflineHydrated();
  invalidateMasterCache();
  await warmAllCollections(true);

  if (typeof window !== 'undefined') {
    emitRealtimeDataChange('sync', 'sync', { refreshedFromServer: true });
    window.dispatchEvent(new CustomEvent('cms_offline_refreshed'));
  }
};

/**
 * Preload clinical data into RAM + IndexedDB when online.
 */
export const preloadOfflineWorkspace = async () => {
  await ensureOfflineHydrated();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  await warmAllCollections(false);
};

/**
 * Core Case 1 & Case 2 reconnect flow:
 * 1. First sync all pending offline operations in order (preserving relationships)
 * 2. Then refresh RAM & IndexedDB with fresh data from MongoDB
 */
export const syncThenRefresh = async ({ forceRefresh = true } = {}) => {
  if (activeSyncPromise) return activeSyncPromise;

  activeSyncPromise = (async () => {
    await ensureOfflineHydrated();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { offline: true, syncedCount: 0, remainingCount: getPendingSyncCount() };
    }

    const pendingBefore = getPendingSyncCount();

    try {
      const me = await authAPI.getProfile();
      if (!me?.success) {
        return { needsReauth: true, pendingCount: pendingBefore };
      }
    } catch (err) {
      if (err?.response?.status === 401) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('cms_sync_needs_reauth', { detail: { pendingCount: pendingBefore } }));
        }
        return { needsReauth: true, pendingCount: pendingBefore };
      }
      if (isNetworkOrOfflineError(err)) {
        return { offline: true, syncedCount: 0, remainingCount: pendingBefore };
      }
    }

    let syncResult = { syncedCount: 0, remainingCount: pendingBefore, errors: [] };
    if (pendingBefore > 0) {
      syncResult = await syncPendingQueue((operations) => syncAPI.sendOfflineBatch(operations));
    }

    if (forceRefresh || syncResult.syncedCount > 0) {
      await refreshAllFromServer();
    }

    return syncResult;
  })();

  try {
    return await activeSyncPromise;
  } finally {
    activeSyncPromise = null;
  }
};
