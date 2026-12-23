import { familyAPI, visitAPI, cutAPI, expenseAPI, syncAPI, authAPI } from '../services/api';
import { preloadPatients } from './patientCache';
import { preloadMasterData, invalidateMasterCache } from '../components/common/MasterDataInput';
import {
  ensureOfflineHydrated,
  cacheFamiliesList,
  cacheVisitsList,
  pruneRemovedServerVisits,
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

const SYNC_VISIT_PAGE_SIZE = 1000;
const SYNC_VISIT_CONCURRENCY = 3;

let activeSyncPromise = null;
let activeWarmPromise = null;

/**
 * Download ALL visits from MongoDB page-by-page (1,000 per page) and persist into IndexedDB.
 * Only prunes deleted visits once every page completes without error so mid-sync drops never lose data.
 */
const syncAllVisitsToIndexedDB = async () => {
  const firstRes = await visitAPI.fetchRecentPageDirect({ limit: SYNC_VISIT_PAGE_SIZE, page: 1 });
  const firstList = firstRes?.visits || firstRes?.data;
  if (!firstRes?.success || !Array.isArray(firstList)) return;

  await cacheVisitsList(firstList, false);

  const seenIds = new Set();
  for (const v of firstList) {
    if (v?._id) seenIds.add(String(v._id));
  }

  const totalCount = Number(firstRes.totalCount || firstList.length);
  const totalPages = Math.max(1, Math.ceil(totalCount / SYNC_VISIT_PAGE_SIZE));

  if (!firstRes.hasMore && totalPages <= 1) {
    await pruneRemovedServerVisits(seenIds);
    return;
  }

  let completedAllPages = true;
  let nextPage = 2;

  while (nextPage <= totalPages || nextPage === 2) {
    const batchPages = [];
    for (let i = 0; i < SYNC_VISIT_CONCURRENCY && nextPage <= totalPages; i += 1) {
      batchPages.push(nextPage);
      nextPage += 1;
    }
    if (batchPages.length === 0) break;

    const results = await Promise.all(
      batchPages.map((page) =>
        visitAPI.fetchRecentPageDirect({ limit: SYNC_VISIT_PAGE_SIZE, page })
      )
    );

    let batchHadMore = false;
    for (const res of results) {
      const list = res?.visits || res?.data;
      if (!res?.success || !Array.isArray(list)) {
        completedAllPages = false;
        continue;
      }
      if (list.length > 0) {
        await cacheVisitsList(list, false);
        for (const v of list) {
          if (v?._id) seenIds.add(String(v._id));
        }
      }
      if (res.hasMore) batchHadMore = true;
    }

    if (!batchHadMore && nextPage > totalPages) break;
  }

  // Handle any extra pages if MongoDB grew past initial totalCount during sync
  let extraPage = totalPages + 1;
  while (completedAllPages && extraPage <= totalPages + 100) {
    const extraRes = await visitAPI.fetchRecentPageDirect({
      limit: SYNC_VISIT_PAGE_SIZE,
      page: extraPage,
    });
    const extraList = extraRes?.visits || extraRes?.data;
    if (!extraRes?.success || !Array.isArray(extraList)) {
      completedAllPages = false;
      break;
    }
    if (extraList.length === 0) break;
    await cacheVisitsList(extraList, false);
    for (const v of extraList) {
      if (v?._id) seenIds.add(String(v._id));
    }
    if (!extraRes.hasMore) break;
    extraPage += 1;
  }

  if (completedAllPages) {
    await pruneRemovedServerVisits(seenIds);
  }
};

const warmAllCollections = async (forcePatients = false) => {
  if (activeWarmPromise) return activeWarmPromise;

  activeWarmPromise = (async () => {
    await Promise.allSettled([
      preloadPatients(forcePatients).catch(() => []),
      familyAPI
        .getAll('', 50000)
        .then((res) => {
          if (res?.success && Array.isArray(res.data) && !res.offline) {
            return cacheFamiliesList(res.data, true);
          }
        })
        .catch(() => { }),
      syncAllVisitsToIndexedDB().catch(() => { }),
      cutAPI
        .getAll({ limit: 50000 })
        .then((res) => {
          if (res?.success && Array.isArray(res.cuts) && !res.offline) {
            return cacheCutsList(res.cuts, true);
          }
        })
        .catch(() => { }),
      expenseAPI
        .getAll({ limit: 50000 })
        .then((res) => {
          if (res?.success && Array.isArray(res.expenses) && !res.offline) {
            return cacheExpensesList(res.expenses, true);
          }
        })
        .catch(() => { }),
      ...MASTER_CATEGORIES.map((cat) => preloadMasterData(cat).catch(() => [])),
    ]);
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
