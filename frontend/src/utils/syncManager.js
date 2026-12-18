import { familyAPI, visitAPI, syncAPI, authAPI } from '../services/api';
import { preloadPatients } from './patientCache';
import { preloadMasterData, invalidateMasterCache } from '../components/common/MasterDataInput';
import {
  ensureOfflineHydrated,
  cacheFamiliesList,
  cacheVisitsList,
  syncPendingQueue,
  getPendingSyncCount,
} from './offlineStore';
import { isNetworkOrOfflineError } from './offlineAuth';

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
];

let activeSyncPromise = null;

/**
 * Refresh RAM + IndexedDB caches from live MongoDB data.
 */
export const refreshAllFromServer = async () => {
  await ensureOfflineHydrated();
  invalidateMasterCache();

  const tasks = [
    preloadPatients(true).catch(() => []),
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
        if (res?.success && Array.isArray(res.data) && !res.offline) {
          return cacheVisitsList(res.data, true);
        }
      })
      .catch(() => { }),
    ...MASTER_CATEGORIES.map((cat) => preloadMasterData(cat).catch(() => [])),
  ];

  await Promise.allSettled(tasks);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('cms_visit_saved', { detail: { refreshedFromServer: true } }));
    window.dispatchEvent(new CustomEvent('cms_offline_refreshed'));
  }
};

/**
 * Preload clinical data into RAM + IndexedDB when online.
 */
export const preloadOfflineWorkspace = async () => {
  await ensureOfflineHydrated();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  await Promise.allSettled([
    preloadPatients().catch(() => []),
    familyAPI
      .getAll('', 2000)
      .then((res) => {
        if (res?.success && Array.isArray(res.data) && !res.offline) {
          return cacheFamiliesList(res.data, true);
        }
      })
      .catch(() => { }),
    visitAPI
      .getRecent({ limit: 300, page: 1 })
      .then((res) => {
        if (res?.success && Array.isArray(res.data) && !res.offline) {
          return cacheVisitsList(res.data, true);
        }
      })
      .catch(() => { }),
    ...MASTER_CATEGORIES.map((cat) => preloadMasterData(cat).catch(() => [])),
  ]);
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

    // Ensure valid online JWT session before attempting batch sync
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

    // Refresh with fresh database records after sync completes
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
