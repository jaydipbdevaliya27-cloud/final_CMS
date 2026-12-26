import { familyAPI, visitAPI, cutAPI, expenseAPI, syncAPI, authAPI } from '../services/api';
import { preloadPatients } from './patientCache';
import { preloadMasterData, invalidateMasterCache } from '../components/common/MasterDataInput';
import {
  ensureOfflineHydrated,
  cacheFamiliesList,
  cacheVisitsList,
  pruneRemovedServerVisits,
  setAllVisitsSyncedFlag,
  cacheCutsList,
  cacheExpensesList,
  getOfflineStorageStats,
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
  'expense_category',
];

const SYNC_VISIT_PAGE_SIZE = 500;

let activeSyncPromise = null;
let activeWarmPromise = null;

const emitSyncProgress = (detail = {}) => {
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent('cms_sync_progress', { detail }));
    } catch {
      // Ignore
    }
  }
};

const fetchWithRetry = async (fn, retries = 2) => {
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (err?.response?.status === 401 || err?.response?.status === 403) {
        throw err;
      }
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
  }
  throw lastErr;
};

/**
 * Download ALL visits from MongoDB using fast keyset cursor pagination (500 per batch)
 * and persist into IndexedDB. Only prunes deleted visits once every batch completes cleanly.
 */
const syncAllVisitsToIndexedDB = async () => {
  const seenIds = new Set();
  let cursorId = '';
  let totalCount = null;
  let visitsSynced = 0;
  let completedAll = true;
  let pageSafety = 0;

  while (pageSafety < 500) {
    pageSafety += 1;
    const params = { limit: SYNC_VISIT_PAGE_SIZE };
    if (cursorId) params.cursorId = cursorId;

    const res = await fetchWithRetry(() => visitAPI.fetchBootstrapVisitsPage(params), 2);
    const list = res?.visits || res?.data;
    if (!res?.success || !Array.isArray(list)) {
      completedAll = false;
      break;
    }

    if (totalCount === null && typeof res.totalCount === 'number') {
      totalCount = res.totalCount;
    }

    if (list.length > 0) {
      await cacheVisitsList(list, false);
      for (const v of list) {
        if (v?._id) seenIds.add(String(v._id));
      }
      visitsSynced += list.length;
      emitSyncProgress({
        syncing: true,
        visitsSynced,
        visitsTotal: totalCount || visitsSynced,
      });
    }

    if (!res.hasMore || !res.nextCursor || list.length === 0) {
      break;
    }
    cursorId = res.nextCursor;
  }

  if (completedAll) {
    if (seenIds.size > 0) {
      await pruneRemovedServerVisits(seenIds);
    }
    await setAllVisitsSyncedFlag(true);
  }
};

const warmAllCollections = async (forceRefresh = false) => {
  if (activeWarmPromise) return activeWarmPromise;

  activeWarmPromise = (async () => {
    emitSyncProgress({ syncing: true, visitsSynced: 0, visitsTotal: null });
    await Promise.allSettled([
      preloadPatients(forceRefresh).catch((err) => {
        console.warn('Offline patient preload failed:', err);
        return [];
      }),
      fetchWithRetry(() => familyAPI.getAll('', 50000), 1)
        .then((res) => {
          if (res?.success && Array.isArray(res.data) && !res.offline) {
            return cacheFamiliesList(res.data, true);
          }
        })
        .catch((err) => {
          console.warn('Offline family preload failed:', err);
        }),
      syncAllVisitsToIndexedDB().catch((err) => {
        console.warn('Offline visit sync failed:', err);
      }),
      fetchWithRetry(() => cutAPI.getAll({ limit: 50000 }), 1)
        .then((res) => {
          if (res?.success && Array.isArray(res.cuts) && !res.offline) {
            return cacheCutsList(res.cuts, true);
          }
        })
        .catch((err) => {
          console.warn('Offline cuts preload failed:', err);
        }),
      fetchWithRetry(() => expenseAPI.getAll({ limit: 50000 }), 1)
        .then((res) => {
          if (res?.success && Array.isArray(res.expenses) && !res.offline) {
            return cacheExpensesList(res.expenses, true);
          }
        })
        .catch((err) => {
          console.warn('Offline expenses preload failed:', err);
        }),
      ...MASTER_CATEGORIES.map((cat) => preloadMasterData(cat, forceRefresh).catch(() => [])),
    ]);

    const stats = await getOfflineStorageStats().catch(() => null);
    emitSyncProgress({ syncing: false, stats });
    return stats;
  })();

  try {
    return await activeWarmPromise;
  } finally {
    activeWarmPromise = null;
  }
};

/**
 * Refresh RAM + IndexedDB caches from live MongoDB data.
 */
export const refreshAllFromServer = async () => {
  await ensureOfflineHydrated();
  invalidateMasterCache();
  const stats = await warmAllCollections(true);

  if (typeof window !== 'undefined') {
    emitRealtimeDataChange('sync', 'sync', { refreshedFromServer: true, stats });
    window.dispatchEvent(new CustomEvent('cms_offline_refreshed', { detail: { stats } }));
  }
  return stats;
};

/**
 * Preload clinical data into RAM + IndexedDB when online.
 */
export const preloadOfflineWorkspace = async () => {
  await ensureOfflineHydrated();
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (activeSyncPromise) return activeSyncPromise;
  await warmAllCollections(false);
};

/**
 * Core Case 1 & Case 2 reconnect & login sync flow:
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
