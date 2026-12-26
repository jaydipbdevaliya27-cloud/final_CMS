import {
  patientCache,
  updateCachedPatient,
  removeCachedPatient,
  removeCachedFamily,
  searchPatientsInMemory,
  searchFamiliesInMemory,
  replaceAllCachedPatients,
} from './patientCache.js';
import { verifyOfflinePasswordOnly } from './offlineAuth.js';

const DB_NAME = 'cms_offline_db_v1';
const DB_VERSION = 3;
const HYDRATE_STORES = ['families', 'visits', 'patients', 'masterData', 'syncQueue', 'cuts', 'expenses'];

let dbPromise = null;
let hydrated = false;
let hydratePromise = null;

// Live in-memory mirrors for fast synchronous/offline reads
let familiesCache = [];
let visitsCache = [];
let masterDataStoreCache = {};
let syncQueueCache = [];
let cutsCache = [];
let expensesCache = [];
let allVisitsSynced = false;

const upper = (v) => (v === undefined || v === null ? '' : String(v).trim().toUpperCase());

const normalizeAllergies = (val) => {
  if (Array.isArray(val)) return val.map(upper).filter(Boolean);
  if (typeof val === 'string') return val.split(',').map(upper).filter(Boolean);
  return [];
};

const makeUuid = () => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

export const makeTempId = (prefix) => `${prefix}${makeUuid()}`;

const emitSyncEvent = (name = 'cms_sync_status_changed', detail = {}) => {
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(name, { detail }));
    } catch {
      // Ignore
    }
  }
};

const openDB = () => {
  if (typeof window === 'undefined' || !window.indexedDB) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        const specs = [
          { name: 'families', keyPath: 'familyId' },
          { name: 'visits', keyPath: '_id' },
          { name: 'patients', keyPath: 'patientId' },
          { name: 'masterData', keyPath: 'type' },
          { name: 'syncQueue', keyPath: 'clientSyncId' },
          { name: 'meta', keyPath: 'key' },
          { name: 'cuts', keyPath: '_id' },
          { name: 'expenses', keyPath: '_id' },
        ];
        for (const s of specs) {
          if (!db.objectStoreNames.contains(s.name)) {
            db.createObjectStore(s.name, { keyPath: s.keyPath });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
};

const idbGetAll = async (storeName) => {
  const db = await openDB();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
};

const idbPutMany = async (storeName, items, clearFirst = false) => {
  const db = await openDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      if (clearFirst) store.clear();
      for (const item of items) {
        if (item) store.put(item);
      }
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
};

const idbDeleteMany = async (storeName, keys = []) => {
  const db = await openDB();
  if (!db || !keys.length) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const k of keys) store.delete(k);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
};

export const ensureOfflineHydrated = async () => {
  if (hydrated) return;
  if (hydratePromise) return hydratePromise;

  hydratePromise = (async () => {
    // Request persistent browser storage so clinic IndexedDB is never auto-evicted
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
        navigator.storage.persist().catch(() => { });
      }
    } catch {
      // Ignore storage persist errors
    }

    const [fams, vis, pats, masterRows, queue, cuts, expenses, metaRows] = await Promise.all([
      ...HYDRATE_STORES.map((s) => idbGetAll(s)),
      idbGetAll('meta'),
    ]);
    const syncedMeta = Array.isArray(metaRows) ? metaRows.find((r) => r?.key === 'allVisitsSynced') : null;
    allVisitsSynced = Boolean(syncedMeta?.value);
    familiesCache = Array.isArray(fams) ? fams : [];
    visitsCache = Array.isArray(vis) ? vis : [];
    if (Array.isArray(pats) && pats.length > 0) {
      const pendingLocalPats = (patientCache || []).filter((p) => p?.isOfflinePending);
      const idbPatIds = new Set(pats.map((p) => p?.patientId));
      const mergedPats = [
        ...pendingLocalPats.filter((p) => !idbPatIds.has(p?.patientId)),
        ...pats,
      ];
      replaceAllCachedPatients(mergedPats, { skipIdbWrite: true });
    }
    masterDataStoreCache = {};
    for (const row of masterRows || []) {
      if (row?.type && Array.isArray(row.items)) {
        masterDataStoreCache[row.type] = row.items;
      }
    }
    syncQueueCache = (Array.isArray(queue) ? queue : []).sort(
      (a, b) => (a.seq || 0) - (b.seq || 0)
    );
    cutsCache = Array.isArray(cuts) ? cuts : [];
    expensesCache = Array.isArray(expenses) ? expenses : [];
    hydrated = true;
    emitSyncEvent('cms_sync_status_changed', { pendingCount: getPendingSyncCount() });
  })();

  return hydratePromise;
};

export const getPendingSyncCount = () =>
  syncQueueCache.filter((op) => op.status !== 'synced').length;

export const getPendingSyncItems = () => [...syncQueueCache];

// --- Cache Savers (called when online API responses arrive) ---

const mergePendingWithServerList = (localList, serverList, idField, offlinePrefix) => {
  const pending = localList.filter((item) => String(item?.[idField] || '').startsWith(offlinePrefix));
  const serverIds = new Set(serverList.map((item) => String(item?.[idField])));
  return [...pending.filter((item) => !serverIds.has(String(item?.[idField]))), ...serverList];
};

export const cacheFamiliesList = async (families = [], replaceAll = false) => {
  await ensureOfflineHydrated();
  if (!Array.isArray(families)) return;

  if (replaceAll) {
    familiesCache = mergePendingWithServerList(familiesCache, families, 'familyId', 'OFF-FAM-');
    await idbPutMany('families', familiesCache, true);
  } else {
    const map = new Map(familiesCache.map((f) => [f.familyId, f]));
    for (const f of families) {
      if (f?.familyId) map.set(f.familyId, f);
    }
    familiesCache = Array.from(map.values());
    await idbPutMany('families', families);
  }
};

export const cachePatientsList = async (patients = [], replaceAll = false) => {
  await ensureOfflineHydrated();
  if (!Array.isArray(patients)) return;
  const compact = patients
    .filter((p) => p && p.patientId)
    .map((p) => ({
      _id: p._id,
      patientId: p.patientId,
      familyId: p.familyId || '',
      name: p.name || '',
      age: p.age || '',
      dob: p.dob || '',
      ageRecordedAt: p.ageRecordedAt || p.createdAt || p.updatedAt || null,
      houseNo: p.houseNo || p.family?.houseNo || '',
      gender: p.gender || '',
      phone: p.phone || '',
      area: p.area || '',
      bloodGroup: p.bloodGroup || '',
      allergies: Array.isArray(p.allergies) ? p.allergies : [],
      relation: p.relation || '',
      isHead: Boolean(p.isHead),
      isOfflinePending: Boolean(p.isOfflinePending),
      totalDue: p.totalDue ?? 0,
      deposit: p.deposit ?? 0,
      family: p.family
        ? {
            familyId: p.family.familyId,
            headName: p.family.headName,
            area: p.family.area || '',
            phone: p.family.phone || '',
            familyDue: p.family.familyDue,
            familyDeposit: p.family.familyDeposit,
          }
        : null,
    }));
  await idbPutMany('patients', compact, replaceAll);
};

export const cacheVisitsList = async (visits = [], replaceAll = false) => {
  await ensureOfflineHydrated();
  if (!Array.isArray(visits)) return;

  if (replaceAll) {
    visitsCache = mergePendingWithServerList(visitsCache, visits, '_id', 'OFF-VIS-');
    await idbPutMany('visits', visitsCache, true);
  } else {
    const map = new Map(visitsCache.map((v) => [String(v._id), v]));
    for (const v of visits) {
      if (v?._id) map.set(String(v._id), v);
    }
    visitsCache = Array.from(map.values());
    await idbPutMany('visits', visits);
  }
};

export const pruneRemovedServerVisits = async (serverVisitIds) => {
  await ensureOfflineHydrated();
  if (!(serverVisitIds instanceof Set) || serverVisitIds.size === 0) return;
  const removedKeys = [];
  visitsCache = visitsCache.filter((v) => {
    const key = v?._id;
    const idStr = String(key || '');
    if (idStr.startsWith('OFF-VIS-') || serverVisitIds.has(idStr)) {
      return true;
    }
    if (key !== undefined && key !== null) {
      removedKeys.push(key);
    }
    return false;
  });
  if (removedKeys.length > 0) {
    await idbDeleteMany('visits', removedKeys);
  }
};

export const getOfflineStorageStats = async () => {
  await ensureOfflineHydrated();
  let usageBytes = null;
  let quotaBytes = null;
  let persisted = null;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usageBytes = est?.usage ?? null;
      quotaBytes = est?.quota ?? null;
    }
    if (typeof navigator !== 'undefined' && navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // Ignore estimate errors
  }
  const masterDataCount = Object.values(masterDataStoreCache).reduce(
    (sum, arr) => sum + (Array.isArray(arr) ? arr.length : 0),
    0
  );
  return {
    visits: visitsCache.length,
    families: familiesCache.length,
    patients: Array.isArray(patientCache) ? patientCache.length : 0,
    masterData: masterDataCount,
    cuts: cutsCache.length,
    expenses: expensesCache.length,
    usageBytes,
    quotaBytes,
    persisted,
  };
};

export const cacheCutsList = async (cuts = [], replaceAll = false) => {
  await ensureOfflineHydrated();
  if (!Array.isArray(cuts)) return;

  if (replaceAll) {
    cutsCache = mergePendingWithServerList(cutsCache, cuts, '_id', 'OFF-CUT-');
    await idbPutMany('cuts', cutsCache, true);
  } else {
    const map = new Map(cutsCache.map((c) => [String(c._id), c]));
    for (const c of cuts) {
      if (c?._id) map.set(String(c._id), c);
    }
    cutsCache = Array.from(map.values());
    await idbPutMany('cuts', cuts);
  }
};

export const cacheExpensesList = async (expenses = [], replaceAll = false) => {
  await ensureOfflineHydrated();
  if (!Array.isArray(expenses)) return;

  if (replaceAll) {
    expensesCache = mergePendingWithServerList(expensesCache, expenses, '_id', 'OFF-EXP-');
    await idbPutMany('expenses', expensesCache, true);
  } else {
    const map = new Map(expensesCache.map((e) => [String(e._id), e]));
    for (const e of expenses) {
      if (e?._id) map.set(String(e._id), e);
    }
    expensesCache = Array.from(map.values());
    await idbPutMany('expenses', expenses);
  }
};

export const cacheMasterItems = async (type, items = []) => {
  await ensureOfflineHydrated();
  if (!type || !Array.isArray(items)) return;
  masterDataStoreCache[type] = items;
  await idbPutMany('masterData', [{ type, items }]);
};

const addLocalMasterItem = async (type, value, category = '') => {
  const clean = upper(value);
  if (!type || !clean) return;
  const list = masterDataStoreCache[type] || [];
  const exists = list.some((i) => upper(i.value) === clean);
  if (!exists) {
    const item = { _id: makeTempId('OFF-MD-'), type, value: clean, category: upper(category), shortcut: '' };
    const next = [...list, item];
    await cacheMasterItems(type, next);
    if (typeof window !== 'undefined' && window.masterDataCache) {
      window.masterDataCache[type] = next;
    }
  }
};

export const getCachedMasterItems = async (type) => {
  await ensureOfflineHydrated();
  return masterDataStoreCache[type] || [];
};

// --- Sync Queue Management ---

const enqueueSyncOperation = async (op) => {
  await ensureOfflineHydrated();
  const maxSeq = syncQueueCache.reduce((m, item) => Math.max(m, item.seq || 0), 0);
  const entry = {
    clientSyncId: makeTempId('SYNC-'),
    seq: maxSeq + 1,
    createdAt: new Date().toISOString(),
    status: 'pending',
    error: null,
    ...op,
  };
  syncQueueCache.push(entry);
  await idbPutMany('syncQueue', [entry]);
  emitSyncEvent('cms_sync_status_changed', { pendingCount: getPendingSyncCount() });
  return entry;
};

const removeSyncOperationsWhere = async (predicate) => {
  await ensureOfflineHydrated();
  const removedIds = [];
  syncQueueCache = syncQueueCache.filter((op) => {
    if (predicate(op)) {
      removedIds.push(op.clientSyncId);
      return false;
    }
    return true;
  });
  if (removedIds.length > 0) {
    await idbDeleteMany('syncQueue', removedIds);
    emitSyncEvent('cms_sync_status_changed', { pendingCount: getPendingSyncCount() });
  }
  return removedIds.length;
};

// --- Local Due Recalculation Helper ---

export const setAllVisitsSyncedFlag = async (synced = true) => {
  await ensureOfflineHydrated();
  allVisitsSynced = Boolean(synced);
  await idbPutMany('meta', [{ key: 'allVisitsSynced', value: allVisitsSynced, updatedAt: new Date().toISOString() }]);
};

export const removeCachedVisitById = async (visitId) => {
  await ensureOfflineHydrated();
  if (!visitId) return;
  const target = String(visitId);
  visitsCache = visitsCache.filter((v) => String(v._id) !== target);
  await idbDeleteMany('visits', [target]);
};

export const applyOnlineDueResponse = async (res, patientIdHint = '', familyIdHint = '') => {
  await ensureOfflineHydrated();
  if (!res || !res.success) return;

  const visit = res.visit || null;
  const targetPid = visit?.patientId || patientIdHint || '';
  const targetFamId =
    visit?.familyId ||
    visit?.familyRef?.familyId ||
    familyIdHint ||
    patientCache.find((p) => p.patientId === targetPid)?.familyId ||
    '';

  const famDueVal = res.familyDue !== undefined ? Number(res.familyDue) : res.famDue;
  const famDepositVal = res.familyDeposit !== undefined ? Number(res.familyDeposit) : res.famDeposit;

  if (targetFamId && (famDueVal !== undefined || famDepositVal !== undefined)) {
    const famIdx = familiesCache.findIndex((f) => f.familyId === targetFamId);
    if (famIdx !== -1) {
      familiesCache[famIdx] = {
        ...familiesCache[famIdx],
        ...(famDueVal !== undefined ? { familyDue: famDueVal } : {}),
        ...(famDepositVal !== undefined ? { familyDeposit: famDepositVal } : {}),
      };
      await idbPutMany('families', [familiesCache[famIdx]]);
    }

    for (const p of patientCache) {
      if (p.familyId === targetFamId && p.patientId !== targetPid) {
        updateCachedPatient({
          ...p,
          family: p.family
            ? {
                ...p.family,
                ...(famDueVal !== undefined ? { familyDue: famDueVal } : {}),
                ...(famDepositVal !== undefined ? { familyDeposit: famDepositVal } : {}),
              }
            : p.family,
        });
      }
    }
  }

  if (targetPid) {
    const pat = patientCache.find((p) => p.patientId === targetPid);
    if (pat) {
      const nextTotalDue = res.totalDue !== undefined ? Number(res.totalDue) : res.patientDue;
      const nextDeposit = res.deposit !== undefined ? Number(res.deposit) : res.patientDeposit;
      const patVisits = visitsCache
        .filter((v) => v.patientId === targetPid)
        .sort((a, b) => new Date(b.createdAt || b.visitDate || 0) - new Date(a.createdAt || a.visitDate || 0))
        .slice(0, 3);
      updateCachedPatient({
        ...pat,
        ...(nextTotalDue !== undefined ? { totalDue: nextTotalDue } : {}),
        ...(nextDeposit !== undefined ? { deposit: nextDeposit } : {}),
        ...(patVisits.length > 0 ? { recentVisits: patVisits } : {}),
        family: pat.family
          ? {
              ...pat.family,
              ...(famDueVal !== undefined ? { familyDue: famDueVal } : {}),
              ...(famDepositVal !== undefined ? { familyDeposit: famDepositVal } : {}),
            }
          : pat.family,
      });
    }
  }
};

const recalculateLocalDues = async (patientId, familyId = '', deltaHint = null) => {
  const cachedPat = patientCache.find((p) => p.patientId === patientId);
  const resolvedFamilyId = String(
    familyId || cachedPat?.familyId || cachedPat?.family?.familyId || ''
  ).trim();

  const patVisits = visitsCache.filter((v) => v.patientId === patientId);
  const pCharge = patVisits.reduce((s, v) => s + (Number(v.charge) || 0), 0);
  const pRecv = patVisits.reduce((s, v) => s + (Number(v.received) || 0), 0);
  const pCacheDiff = pCharge - pRecv;

  let pDiff = pCacheDiff;
  if (!allVisitsSynced && deltaHint && typeof deltaHint.patNetDelta === 'number' && cachedPat) {
    const prevPatBalance = (Number(cachedPat.totalDue) || 0) - (Number(cachedPat.deposit) || 0);
    const cacheBeforeDelta = pCacheDiff - deltaHint.patNetDelta;
    if (Math.abs(prevPatBalance - cacheBeforeDelta) > 0.01) {
      pDiff = prevPatBalance + deltaHint.patNetDelta;
    }
  }
  const totalDue = pDiff > 0 ? pDiff : 0;
  const deposit = pDiff < 0 ? Math.abs(pDiff) : 0;

  let famDue = 0;
  let famDeposit = 0;
  let famSummaryObj = cachedPat?.family || null;

  if (resolvedFamilyId) {
    const famIdx = familiesCache.findIndex((f) => f.familyId === resolvedFamilyId);
    const mergedFam = famIdx !== -1
      ? familiesCache[famIdx]
      : getMergedFamilies().find((f) => f.familyId === resolvedFamilyId) || null;

    const famMemberIds = new Set(
      patientCache.filter((p) => p.familyId === resolvedFamilyId).map((p) => p.patientId)
    );
    const famVisits = visitsCache.filter(
      (v) =>
        v.familyId === resolvedFamilyId ||
        v.familyRef?.familyId === resolvedFamilyId ||
        famMemberIds.has(v.patientId)
    );
    const fCharge = famVisits.reduce((s, v) => s + (Number(v.charge) || 0), 0);
    const fRecv = famVisits.reduce((s, v) => s + (Number(v.received) || 0), 0);
    const fCacheDiff = fCharge - fRecv;

    let fDiff = fCacheDiff;
    if (!allVisitsSynced && deltaHint && typeof deltaHint.famNetDelta === 'number' && (mergedFam || cachedPat?.family)) {
      const refFam = mergedFam || cachedPat.family;
      const prevFamBalance = (Number(refFam.familyDue) || 0) - (Number(refFam.familyDeposit) || 0);
      const famCacheBeforeDelta = fCacheDiff - deltaHint.famNetDelta;
      if (Math.abs(prevFamBalance - famCacheBeforeDelta) > 0.01) {
        fDiff = prevFamBalance + deltaHint.famNetDelta;
      }
    }
    famDue = fDiff > 0 ? fDiff : 0;
    famDeposit = fDiff < 0 ? Math.abs(fDiff) : 0;

    if (famIdx !== -1) {
      familiesCache[famIdx] = {
        ...familiesCache[famIdx],
        familyDue: famDue,
        familyDeposit: famDeposit,
      };
      await idbPutMany('families', [familiesCache[famIdx]]);
    } else if (mergedFam) {
      const updatedFamEntry = {
        ...mergedFam,
        familyDue: famDue,
        familyDeposit: famDeposit,
      };
      familiesCache.unshift(updatedFamEntry);
      await idbPutMany('families', [updatedFamEntry]);
    }

    const baseFam = mergedFam || cachedPat?.family || {};
    famSummaryObj = {
      familyId: resolvedFamilyId,
      headName: baseFam.headName || (cachedPat?.isHead ? cachedPat.name : 'Family Head'),
      area: baseFam.area || cachedPat?.area || '',
      houseNo: baseFam.houseNo || cachedPat?.houseNo || '',
      phone: baseFam.phone || cachedPat?.phone || '',
      familyDue: famDue,
      familyDeposit: famDeposit,
    };

    // Keep all sibling family members' familyDue/familyDeposit synchronized offline
    for (const member of [...patientCache]) {
      if (member.familyId === resolvedFamilyId && member.patientId !== patientId) {
        updateCachedPatient({
          ...member,
          family: {
            ...(member.family || famSummaryObj),
            familyDue: famDue,
            familyDeposit: famDeposit,
          },
        });
      }
    }
  }

  if (cachedPat) {
    updateCachedPatient({
      ...cachedPat,
      totalDue,
      deposit,
      recentVisits: [...patVisits]
        .sort((a, b) => new Date(b.createdAt || b.visitDate || 0) - new Date(a.createdAt || a.visitDate || 0))
        .slice(0, 3),
      family: resolvedFamilyId ? famSummaryObj : cachedPat.family,
    });
  }

  return {
    totalDue,
    deposit,
    familyDue: famDue,
    familyDeposit: famDeposit,
    patientDue: totalDue,
    patientDeposit: deposit,
    famDue,
    famDeposit,
  };
};

// --- Offline Read APIs ---

const getMergedFamilies = () => {
  const byId = new Map();
  for (const f of familiesCache) {
    if (f?.familyId) byId.set(f.familyId, f);
  }
  for (const famSummary of searchFamiliesInMemory('', 5000)) {
    if (!byId.has(famSummary.familyId)) {
      const members = patientCache.filter((p) => p.familyId === famSummary.familyId);
      const head = members.find((m) => m.isHead) || members[0];
      byId.set(famSummary.familyId, {
        ...famSummary,
        _id: famSummary.familyId,
        headPatientId: head || null,
        members,
        membersCount: members.length || 1,
      });
    }
  }
  return Array.from(byId.values());
};

export const offlineGetNextFamilyId = async () => {
  await ensureOfflineHydrated();
  const numericIds = getMergedFamilies()
    .map((f) => parseInt(String(f.familyId || ''), 10))
    .filter((n) => !Number.isNaN(n) && n > 0);
  const nextSeq = (numericIds.length ? Math.max(...numericIds) : 0) + 1;
  return {
    success: true,
    offline: true,
    nextFamilyId: String(nextSeq).padStart(5, '0'),
  };
};

export const offlineGetFamilies = async (search = '') => {
  await ensureOfflineHydrated();
  const all = getMergedFamilies().sort(
    (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
  );
  const q = String(search || '').trim().toUpperCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

  let filtered = all;
  if (tokens.length > 0) {
    filtered = all.filter((fam) => {
      const membersText = (fam.members || [])
        .map((m) => `${m.name || ''} ${m.patientId || ''}`)
        .join(' ');
      const hay = `${fam.headName || ''} FAM-${fam.familyId} ${fam.familyId} ${fam.area || ''} ${fam.phone || ''} ${membersText}`.toUpperCase();
      return tokens.every((t) => hay.includes(t));
    });
  }

  return {
    success: true,
    offline: true,
    count: filtered.length,
    totalCount: filtered.length,
    data: filtered.slice(0, 100),
  };
};

export const offlineGetFamilyById = async (familyId) => {
  await ensureOfflineHydrated();
  const cleanId = String(familyId || '').trim();
  const all = getMergedFamilies();
  const family = all.find((f) => f.familyId === cleanId);
  if (!family) {
    return { success: false, offline: true, message: `Family FAM-${cleanId} not found offline.` };
  }
  const membersFromCache = patientCache.filter((p) => p.familyId === cleanId);
  const members = membersFromCache.length > 0 ? membersFromCache : family.members || [];
  return {
    success: true,
    offline: true,
    family,
    members,
  };
};

export const offlineGetPatients = async (search = '', familyId = '') => {
  await ensureOfflineHydrated();
  let list;
  if (familyId && familyId.trim()) {
    list = patientCache.filter((p) => p.familyId === familyId.trim());
  } else if (search && search.trim()) {
    list = searchPatientsInMemory(search, 50);
  } else {
    list = patientCache;
  }

  const enriched = list.map((p) => {
    const localVisits = visitsCache
      .filter((v) => v.patientId === p.patientId)
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      .slice(0, 3);
    return localVisits.length > 0 ? { ...p, recentVisits: localVisits } : p;
  });

  return {
    success: true,
    offline: true,
    count: enriched.length,
    data: enriched,
  };
};

export const offlineGetPatientById = async (id) => {
  await ensureOfflineHydrated();
  const key = String(id || '').trim();
  const patient = patientCache.find((p) => p.patientId === key || String(p._id) === key);
  if (!patient) {
    return { success: false, offline: true, message: 'Patient not found in offline cache.' };
  }
  const fam = patient.familyId
    ? getMergedFamilies().find((f) => f.familyId === patient.familyId) || patient.family || null
    : null;
  return {
    success: true,
    offline: true,
    patient,
    family: fam,
  };
};

const buildPatientAndFamilyMaps = () => {
  const patMap = new Map();
  for (const p of patientCache || []) {
    if (p?.patientId) patMap.set(p.patientId, p);
  }
  const famMap = new Map();
  for (const f of getMergedFamilies()) {
    if (f?.familyId) famMap.set(f.familyId, f);
  }
  return { patMap, famMap };
};

const formatOfflineVisit = (v, patMap = null, famMap = null) => {
  const pat = patMap
    ? patMap.get(v.patientId)
    : patientCache.find((p) => p.patientId === v.patientId);
  const fam = pat?.familyId
    ? (famMap ? famMap.get(pat.familyId) : getMergedFamilies().find((f) => f.familyId === pat.familyId)) || pat.family
    : null;
  return {
    ...v,
    patientName: v.patientName || pat?.name || 'Patient',
    age: v.age ?? pat?.age ?? '',
    dob: v.dob ?? pat?.dob ?? '',
    ageRecordedAt: v.ageRecordedAt ?? pat?.ageRecordedAt ?? pat?.createdAt ?? null,
    phone: v.phone ?? pat?.phone ?? '',
    allergies: Array.isArray(pat?.allergies) ? pat.allergies : (v.allergies || []),
    patientTotalDue: pat !== undefined ? Number(pat.totalDue || 0) : (v.patientTotalDue ?? null),
    familyId: v.familyId || pat?.familyId || '',
    patientRef: v.patientRef || pat || null,
    familyRef: v.familyRef || fam || null,
    complaint: v.complaint || (Array.isArray(v.complaintList) ? v.complaintList.filter(Boolean).join(', ') : ''),
    investigation:
      v.investigation ||
      (Array.isArray(v.investigationList)
        ? v.investigationList.map((i) => (typeof i === 'string' ? i : i?.reportType || '')).filter(Boolean).join(', ')
        : ''),
  };
};

export const offlineGetVisits = async ({ patientId, familyId } = {}) => {
  await ensureOfflineHydrated();
  let list = visitsCache;
  if (patientId) {
    list = list.filter((v) => v.patientId === String(patientId).trim());
  } else if (familyId) {
    const famId = String(familyId).trim();
    const memberIds = new Set(
      patientCache.filter((p) => p.familyId === famId).map((p) => p.patientId)
    );
    list = list.filter((v) => v.familyId === famId || memberIds.has(v.patientId));
  }
  const { patMap, famMap } = buildPatientAndFamilyMaps();
  const sorted = [...list]
    .sort((a, b) => new Date(b.visitDate || b.createdAt || 0) - new Date(a.visitDate || a.createdAt || 0))
    .map((v) => formatOfflineVisit(v, patMap, famMap));
  return {
    success: true,
    offline: true,
    count: sorted.length,
    data: sorted,
  };
};

export const offlineGetRecentVisits = async ({ search = '', period = 'all', date = '', limit = 150, page = 1 } = {}) => {
  await ensureOfflineHydrated();
  const { patMap, famMap } = buildPatientAndFamilyMaps();
  let list = visitsCache;

  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const yDate = new Date();
  yDate.setDate(yDate.getDate() - 1);
  const yStr = `${yDate.getFullYear()}-${pad(yDate.getMonth() + 1)}-${pad(yDate.getDate())}`;

  if (period === 'today') list = list.filter((v) => v.visitDate === todayStr);
  else if (period === 'yesterday') list = list.filter((v) => v.visitDate === yStr);
  else if (period === 'custom' && date) list = list.filter((v) => v.visitDate === date);

  const q = String(search || '').trim().toUpperCase();
  if (q) {
    list = list.filter((v) => {
      const pat = patMap.get(v.patientId);
      const pName = v.patientName || pat?.name || '';
      const pPhone = v.phone || pat?.phone || '';
      const pFam = v.familyId || pat?.familyId || '';
      const comp = v.complaint || (Array.isArray(v.complaintList) ? v.complaintList.join(' ') : '');
      const inv =
        v.investigation ||
        (Array.isArray(v.investigationList)
          ? v.investigationList.map((i) => (typeof i === 'string' ? i : i?.reportType || '')).join(' ')
          : '');
      const hay = `${pName} ${v.patientId || ''} ${pFam} ${pPhone} ${comp} ${inv} ${v.reference || ''}`.toUpperCase();
      return hay.includes(q);
    });
  } else {
    list = [...list];
  }

  list.sort((a, b) => {
    const da = String(a.visitDate || '').slice(0, 10);
    const db = String(b.visitDate || '').slice(0, 10);
    if (db !== da) return db.localeCompare(da);
    return new Date(b.createdAt || b.updatedAt || 0) - new Date(a.createdAt || a.updatedAt || 0);
  });

  const totalCount = list.length;
  const start = (Math.max(1, page) - 1) * limit;
  const paged = list.slice(start, start + limit).map((v) => formatOfflineVisit(v, patMap, famMap));

  return {
    success: true,
    offline: true,
    count: paged.length,
    totalCount,
    page,
    hasMore: start + paged.length < totalCount,
    visits: paged,
    data: paged,
  };
};

export const offlineGetMasterItems = async (type = '', search = '', page = 1, limit = 50) => {
  await ensureOfflineHydrated();
  const list = masterDataStoreCache[type] || [];
  const q = String(search || '').trim().toUpperCase();
  const filtered = q
    ? list.filter(
        (i) =>
          (i.value || '').toUpperCase().includes(q) ||
          (i.shortcut || '').toUpperCase().includes(q) ||
          (i.category || '').toUpperCase().includes(q)
      )
    : list;

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const pageLimit = Math.max(1, parseInt(limit, 10) || 50);
  const total = filtered.length;
  const totalPages = Math.ceil(total / pageLimit) || 1;
  const start = (pageNum - 1) * pageLimit;
  const paged = filtered.slice(start, start + pageLimit);

  return {
    success: true,
    offline: true,
    count: paged.length,
    total,
    page: pageNum,
    totalPages,
    data: paged,
  };
};

export const offlineAddMasterItem = async (payload = {}) => {
  await ensureOfflineHydrated();
  const type = String(payload.type || '').trim().toLowerCase();
  const rawVal = String(payload.value || '').trim();
  if (!type || !rawVal) {
    throw new Error('Category type and name/value are required');
  }

  const trimmedValue = type === 'dietary' ? rawVal : upper(rawVal);
  const trimmedShortcut = upper(payload.shortcut);
  const trimmedCategory = upper(payload.category);

  const list = masterDataStoreCache[type] || [];
  const existing = list.find((i) => upper(i.value) === upper(trimmedValue));
  if (existing) {
    const err = new Error(`"${trimmedValue}" already exists under ${type}`);
    err.response = { status: 400, data: { success: false, message: err.message, item: existing } };
    throw err;
  }

  const newItem = {
    _id: makeTempId('OFF-MD-'),
    type,
    value: trimmedValue,
    shortcut: trimmedShortcut,
    category: trimmedCategory,
    isOfflinePending: true,
    createdAt: new Date().toISOString(),
  };

  const next = [newItem, ...list];
  await cacheMasterItems(type, next);
  if (typeof window !== 'undefined' && window.masterDataCache) {
    window.masterDataCache[type] = next;
  }

  await enqueueSyncOperation({
    opType: 'CREATE_MASTER_DATA',
    clientMasterId: newItem._id,
    payload: {
      type,
      value: trimmedValue,
      shortcut: trimmedShortcut,
      category: trimmedCategory,
      createdAt: newItem.createdAt,
    },
  });

  return {
    success: true,
    offline: true,
    message: 'Master item added offline. Will sync when online.',
    data: newItem,
  };
};

export const offlineUpdateMasterItem = async (id, payload = {}) => {
  await ensureOfflineHydrated();
  const strId = String(id || '');
  let resolvedType = String(payload.type || '').trim().toLowerCase();
  let list = resolvedType ? masterDataStoreCache[resolvedType] || [] : [];
  let idx = list.findIndex((i) => String(i._id) === strId);

  if (idx === -1) {
    for (const [t, arr] of Object.entries(masterDataStoreCache)) {
      const foundIdx = (arr || []).findIndex((i) => String(i._id) === strId);
      if (foundIdx !== -1) {
        resolvedType = t;
        list = arr;
        idx = foundIdx;
        break;
      }
    }
  }

  if (idx === -1 || !resolvedType) {
    throw new Error('Master item not found in offline cache');
  }

  const existing = list[idx];
  const updated = {
    ...existing,
    value:
      payload.value && String(payload.value).trim()
        ? resolvedType === 'dietary'
          ? String(payload.value).trim()
          : upper(payload.value)
        : existing.value,
    shortcut: payload.shortcut !== undefined ? upper(payload.shortcut) : existing.shortcut,
    category: payload.category !== undefined ? upper(payload.category) : existing.category,
    updatedAt: new Date().toISOString(),
  };

  const next = [...list];
  next[idx] = updated;
  await cacheMasterItems(resolvedType, next);
  if (typeof window !== 'undefined' && window.masterDataCache) {
    window.masterDataCache[resolvedType] = next;
  }

  await enqueueSyncOperation({
    opType: 'UPDATE_MASTER_DATA',
    targetId: strId,
    payload: { ...payload, type: resolvedType },
  });

  return {
    success: true,
    offline: true,
    message: 'Master item updated offline.',
    data: updated,
  };
};

export const offlineDeleteMasterItem = async (id, type = '') => {
  await ensureOfflineHydrated();
  const strId = String(id || '');
  let resolvedType = String(type || '').trim().toLowerCase();
  if (!resolvedType || !(masterDataStoreCache[resolvedType] || []).some((i) => String(i._id) === strId)) {
    for (const [t, arr] of Object.entries(masterDataStoreCache)) {
      if ((arr || []).some((i) => String(i._id) === strId)) {
        resolvedType = t;
        break;
      }
    }
  }

  if (resolvedType && Array.isArray(masterDataStoreCache[resolvedType])) {
    const next = masterDataStoreCache[resolvedType].filter((i) => String(i._id) !== strId);
    await cacheMasterItems(resolvedType, next);
    if (typeof window !== 'undefined' && window.masterDataCache) {
      window.masterDataCache[resolvedType] = next;
    }
  }

  if (strId.startsWith('OFF-MD-')) {
    await removeSyncOperationsWhere((op) => op.clientMasterId === strId || op.targetId === strId);
  } else {
    await removeSyncOperationsWhere((op) => op.targetId === strId);
    await enqueueSyncOperation({
      opType: 'DELETE_MASTER_DATA',
      targetId: strId,
      masterType: resolvedType,
    });
  }

  return {
    success: true,
    offline: true,
    message: 'Master item deleted offline.',
  };
};

// --- Offline Mutation Handlers (Preserve Relationships & Enqueue Sync) ---

export const offlineRegisterFamilyHead = async (payload, enqueue = true) => {
  await ensureOfflineHydrated();
  const normalizedHeadName = upper(payload.headName);
  if (!normalizedHeadName) {
    throw new Error('Family head name is required');
  }

  const dup = getMergedFamilies().find((f) => upper(f.headName) === normalizedHeadName);
  if (dup) {
    const err = new Error(`Head "${normalizedHeadName}" is already registered (Family ID: FAM-${dup.familyId}).`);
    err.response = { status: 409, data: { success: false, code: 'DUPLICATE_HEAD', message: err.message } };
    throw err;
  }

  const tempFamilyId = makeTempId('OFF-FAM-');
  const tempPatientId = makeTempId('OFF-PAT-');
  const nowIso = new Date().toISOString();

  const familySummary = {
    familyId: tempFamilyId,
    headName: normalizedHeadName,
    area: upper(payload.area),
    houseNo: upper(payload.houseNo),
    phone: String(payload.phone || '').trim(),
    familyDue: 0,
    familyDeposit: 0,
  };

  const patient = {
    _id: tempPatientId,
    patientId: tempPatientId,
    familyId: tempFamilyId,
    familyRef: tempFamilyId,
    name: normalizedHeadName,
    age: upper(payload.age),
    dob: payload.dob ? String(payload.dob).trim() : '',
    ageRecordedAt: payload.ageRecordedAt || (payload.age ? nowIso : null),
    gender: payload.gender ? String(payload.gender).trim() : '',
    bloodGroup: upper(payload.bloodGroup),
    allergies: normalizeAllergies(payload.allergies),
    area: upper(payload.area),
    houseNo: upper(payload.houseNo),
    phone: String(payload.phone || '').trim(),
    relation: 'Self',
    isHead: true,
    registrationDoneBy: payload.registrationDoneBy || 'Self (Head of Family)',
    totalDue: 0,
    deposit: 0,
    family: familySummary,
    isOfflinePending: true,
    createdAt: nowIso,
  };

  const family = {
    ...familySummary,
    _id: tempFamilyId,
    headPatientId: patient,
    registrationDoneBy: payload.registrationDoneBy || 'Self (Head of Family)',
    membersCount: 1,
    members: [patient],
    isOfflinePending: true,
    createdAt: nowIso,
  };

  familiesCache.unshift(family);
  await idbPutMany('families', [family]);
  updateCachedPatient(patient);

  if (enqueue) {
    await enqueueSyncOperation({
      opType: 'CREATE_FAMILY',
      clientFamilyId: tempFamilyId,
      clientHeadPatientId: tempPatientId,
      payload: {
        ...payload,
        createdAt: nowIso,
      },
    });
  }

  return {
    success: true,
    offline: true,
    message: 'Family head registered offline. Will sync when internet returns.',
    family,
    patient,
  };
};

export const offlineUpdateFamily = async (familyId, payload) => {
  await ensureOfflineHydrated();
  const idx = familiesCache.findIndex((f) => f.familyId === familyId);
  const existing = idx !== -1 ? familiesCache[idx] : getMergedFamilies().find((f) => f.familyId === familyId);
  if (!existing) throw new Error('Family not found in offline cache');

  const nextHeadName = payload.headName ? upper(payload.headName) : existing.headName;
  const nextArea = payload.area !== undefined ? upper(payload.area) : existing.area;
  const nextHouseNo = payload.houseNo !== undefined ? upper(payload.houseNo) : existing.houseNo;
  const nextPhone = payload.phone !== undefined ? String(payload.phone).trim() : existing.phone;
  const nextAllergies = payload.allergies !== undefined ? normalizeAllergies(payload.allergies) : undefined;

  const existingHeadObj =
    existing.headPatientId && typeof existing.headPatientId === 'object' ? existing.headPatientId : {};
  const updatedHeadObj = {
    ...existingHeadObj,
    name: nextHeadName,
    area: nextArea,
    houseNo: nextHouseNo,
    phone: nextPhone,
    ...(payload.age !== undefined ? { age: upper(payload.age) } : {}),
    ...(payload.dob !== undefined ? { dob: payload.dob } : {}),
    ...(payload.gender !== undefined ? { gender: payload.gender } : {}),
    ...(payload.bloodGroup !== undefined ? { bloodGroup: upper(payload.bloodGroup) } : {}),
    ...(nextAllergies !== undefined ? { allergies: nextAllergies } : {}),
  };

  const updated = {
    ...existing,
    headName: nextHeadName,
    area: nextArea,
    houseNo: nextHouseNo,
    phone: nextPhone,
    registrationDoneBy: payload.registrationDoneBy || existing.registrationDoneBy,
    headPatientId: updatedHeadObj,
    members: Array.isArray(existing.members)
      ? existing.members.map((m) => (m.isHead ? { ...m, ...updatedHeadObj } : { ...m, area: nextArea, houseNo: nextHouseNo, phone: nextPhone }))
      : existing.members,
  };

  if (idx !== -1) familiesCache[idx] = updated;
  else familiesCache.unshift(updated);
  await idbPutMany('families', [updated]);

  for (const p of patientCache) {
    if (p.familyId === familyId) {
      updateCachedPatient({
        ...p,
        ...(p.isHead ? updatedHeadObj : {}),
        family: {
          ...(p.family || {}),
          familyId,
          headName: nextHeadName,
          area: nextArea,
          houseNo: nextHouseNo,
          phone: nextPhone,
        },
      });
    }
  }

  await enqueueSyncOperation({
    opType: 'UPDATE_FAMILY',
    targetId: familyId,
    payload,
  });

  return { success: true, offline: true, family: updated };
};

export const offlineDeleteFamily = async (familyId) => {
  await ensureOfflineHydrated();
  const cleanId = String(familyId || '').trim();
  const memberIds = new Set(
    patientCache.filter((p) => p.familyId === cleanId).map((p) => p.patientId)
  );

  familiesCache = familiesCache.filter((f) => f.familyId !== cleanId);
  await idbDeleteMany('families', [cleanId]);
  removeCachedFamily(cleanId);

  const deletedVisitIds = [];
  visitsCache = visitsCache.filter((v) => {
    if (v.familyId === cleanId || memberIds.has(v.patientId)) {
      deletedVisitIds.push(String(v._id));
      return false;
    }
    return true;
  });
  await idbDeleteMany('visits', deletedVisitIds);

  if (cleanId.startsWith('OFF-FAM-')) {
    await removeSyncOperationsWhere(
      (op) =>
        op.clientFamilyId === cleanId ||
        op.targetId === cleanId ||
        op.payload?.familyId === cleanId ||
        (op.clientPatientId && memberIds.has(op.clientPatientId)) ||
        (op.payload?.patientId && memberIds.has(op.payload.patientId))
    );
  } else {
    await removeSyncOperationsWhere(
      (op) =>
        op.targetId === cleanId ||
        op.payload?.familyId === cleanId ||
        (op.payload?.patientId && memberIds.has(op.payload.patientId))
    );
    await enqueueSyncOperation({
      opType: 'DELETE_FAMILY',
      targetId: cleanId,
    });
  }

  return {
    success: true,
    offline: true,
    message: `Family FAM-${cleanId} deleted offline. Will sync when online.`,
  };
};

export const offlineAddPatientMember = async (payload, enqueue = true) => {
  await ensureOfflineHydrated();
  const cleanName = upper(payload.name);
  if (!cleanName) throw new Error('Member full name is required.');

  const rawFamId = String(payload.familyId || '').trim();
  const isUnlinked = !rawFamId || rawFamId === 'UNLINKED';
  const parentFam = !isUnlinked
    ? getMergedFamilies().find((f) => f.familyId === rawFamId)
    : null;

  if (!isUnlinked && !parentFam) {
    throw new Error(`Family with ID FAM-${rawFamId} not found in offline cache.`);
  }

  const tempPatientId = makeTempId('OFF-PAT-');
  const nowIso = new Date().toISOString();

  const familySummary = parentFam
    ? {
        familyId: parentFam.familyId,
        headName: parentFam.headName,
        area: parentFam.area || '',
        houseNo: parentFam.houseNo || '',
        phone: parentFam.phone || '',
        familyDue: parentFam.familyDue || 0,
        familyDeposit: parentFam.familyDeposit || 0,
      }
    : null;

  const patient = {
    _id: tempPatientId,
    patientId: tempPatientId,
    familyId: parentFam ? parentFam.familyId : '',
    familyRef: parentFam ? parentFam._id || parentFam.familyId : null,
    name: cleanName,
    relation: isUnlinked ? 'INDIVIDUAL' : payload.relation || 'Member',
    age: upper(payload.age),
    dob: payload.dob ? String(payload.dob).trim() : '',
    ageRecordedAt: payload.ageRecordedAt || (payload.age ? nowIso : null),
    gender: payload.gender ? String(payload.gender).trim() : '',
    bloodGroup: upper(payload.bloodGroup),
    allergies: normalizeAllergies(payload.allergies),
    area: upper(payload.area) || parentFam?.area || '',
    houseNo: upper(payload.houseNo) || parentFam?.houseNo || '',
    phone: String(payload.phone || '').trim() || parentFam?.phone || '',
    isHead: false,
    registrationDoneBy: isUnlinked ? 'Individual Patient' : 'Family Member',
    totalDue: 0,
    deposit: 0,
    family: familySummary,
    isOfflinePending: true,
    createdAt: nowIso,
  };

  updateCachedPatient(patient);

  if (parentFam) {
    const famIdx = familiesCache.findIndex((f) => f.familyId === parentFam.familyId);
    const updatedFam = {
      ...parentFam,
      membersCount: (parentFam.membersCount || (parentFam.members || []).length || 1) + 1,
      members: [...(parentFam.members || []), patient],
    };
    if (famIdx !== -1) familiesCache[famIdx] = updatedFam;
    else familiesCache.unshift(updatedFam);
    await idbPutMany('families', [updatedFam]);
  }

  if (enqueue) {
    await enqueueSyncOperation({
      opType: 'CREATE_PATIENT',
      clientPatientId: tempPatientId,
      payload: {
        ...payload,
        createdAt: nowIso,
      },
    });
  }

  return {
    success: true,
    offline: true,
    message: `Member "${patient.name}" registered offline. Will sync when online.`,
    patient,
    family: parentFam || null,
  };
};

export const offlineUpdatePatient = async (id, payload) => {
  await ensureOfflineHydrated();
  const existing = patientCache.find((p) => p.patientId === id || String(p._id) === String(id));
  if (!existing) throw new Error('Patient not found in offline cache.');

  const { familyAction, newFamilyHeadName, ...rest } = payload;
  let nextFamilyId = existing.familyId || '';
  let nextFamilyObj = existing.family || null;
  let nextIsHead = existing.isHead;
  let nextRelation = rest.relation !== undefined ? upper(rest.relation) : existing.relation;

  if (familyAction === 'unlink') {
    nextFamilyId = '';
    nextFamilyObj = null;
    nextIsHead = false;
    nextRelation = 'INDIVIDUAL';
  } else if (familyAction === 'link-existing' && rest.familyId) {
    const targetFam = getMergedFamilies().find((f) => f.familyId === String(rest.familyId).trim());
    if (!targetFam) throw new Error(`Family FAM-${rest.familyId} not found in offline cache.`);
    nextFamilyId = targetFam.familyId;
    nextFamilyObj = {
      familyId: targetFam.familyId,
      headName: targetFam.headName,
      area: targetFam.area || '',
      houseNo: targetFam.houseNo || '',
      phone: targetFam.phone || '',
      familyDue: targetFam.familyDue || 0,
      familyDeposit: targetFam.familyDeposit || 0,
    };
    nextIsHead = false;
    nextRelation = 'MEMBER';
  } else if (familyAction === 'create-head' && newFamilyHeadName?.trim()) {
    const headName = upper(newFamilyHeadName);
    const patName = upper(rest.name || existing.name);
    const famRes = await offlineRegisterFamilyHead({
      headName,
      age: headName === patName ? (rest.age ?? existing.age) : '',
      dob: headName === patName ? (rest.dob ?? existing.dob) : '',
      gender: headName === patName ? (rest.gender ?? existing.gender) : '',
      phone: rest.phone ?? existing.phone,
      houseNo: rest.houseNo ?? existing.houseNo,
      area: rest.area ?? existing.area,
    });
    nextFamilyId = famRes.family.familyId;
    nextFamilyObj = famRes.family;
    nextIsHead = headName === patName;
    nextRelation = nextIsHead ? 'SELF' : 'MEMBER';
  }

  const updated = {
    ...existing,
    ...rest,
    name: rest.name !== undefined ? upper(rest.name) : existing.name,
    relation: nextRelation,
    age: rest.age !== undefined ? upper(rest.age) : existing.age,
    bloodGroup: rest.bloodGroup !== undefined ? upper(rest.bloodGroup) : existing.bloodGroup,
    area: rest.area !== undefined ? upper(rest.area) : existing.area,
    houseNo: rest.houseNo !== undefined ? upper(rest.houseNo) : existing.houseNo,
    allergies: rest.allergies !== undefined ? normalizeAllergies(rest.allergies) : existing.allergies,
    familyId: nextFamilyId,
    isHead: nextIsHead,
    family: nextFamilyObj,
  };
  updateCachedPatient(updated);

  // Sync member entry inside familiesCache
  if (nextFamilyId) {
    const fIdx = familiesCache.findIndex((f) => f.familyId === nextFamilyId);
    if (fIdx !== -1) {
      const fam = familiesCache[fIdx];
      const members = Array.isArray(fam.members) ? [...fam.members] : [];
      const mIdx = members.findIndex((m) => m.patientId === updated.patientId);
      if (mIdx !== -1) members[mIdx] = updated;
      else members.push(updated);
      familiesCache[fIdx] = {
        ...fam,
        headName: updated.isHead ? updated.name : fam.headName,
        members,
        membersCount: members.length,
      };
      await idbPutMany('families', [familiesCache[fIdx]]);
    }
  }

  await enqueueSyncOperation({
    opType: 'UPDATE_PATIENT',
    targetId: existing.patientId || id,
    payload: {
      ...payload,
      ...(familyAction === 'create-head' && nextFamilyId ? { familyAction: 'link-existing', familyId: nextFamilyId } : {}),
    },
  });

  return { success: true, offline: true, patient: updated, family: nextFamilyObj };
};

export const offlineDeletePatient = async (idOrPid) => {
  await ensureOfflineHydrated();
  const key = String(idOrPid || '').trim();
  const existing = patientCache.find((p) => p.patientId === key || String(p._id) === key);
  if (!existing) throw new Error('Patient not found in offline cache.');

  const { patientId, _id, familyId, isHead } = existing;
  removeCachedPatient(patientId, _id);

  // Cascade delete patient's visits locally
  const deletedVisitIds = [];
  visitsCache = visitsCache.filter((v) => {
    if (v.patientId === patientId) {
      deletedVisitIds.push(String(v._id));
      return false;
    }
    return true;
  });
  await idbDeleteMany('visits', deletedVisitIds);

  // Update or remove parent family in familiesCache
  if (familyId) {
    const remaining = patientCache.filter((p) => p.familyId === familyId);
    if (remaining.length === 0) {
      familiesCache = familiesCache.filter((f) => f.familyId !== familyId);
      await idbDeleteMany('families', [familyId]);
    } else {
      const fIdx = familiesCache.findIndex((f) => f.familyId === familyId);
      if (fIdx !== -1) {
        const fam = familiesCache[fIdx];
        const nextMembers = remaining.map((m, idx) =>
          isHead && idx === 0 ? { ...m, isHead: true, relation: 'Self' } : m
        );
        if (isHead && nextMembers[0]) updateCachedPatient(nextMembers[0]);
        const updatedFam = {
          ...fam,
          headName: isHead && nextMembers[0] ? nextMembers[0].name : fam.headName,
          headPatientId: isHead && nextMembers[0] ? nextMembers[0] : fam.headPatientId,
          membersCount: nextMembers.length,
          members: nextMembers,
        };
        familiesCache[fIdx] = updatedFam;
        await idbPutMany('families', [updatedFam]);
        await recalculateLocalDues(nextMembers[0]?.patientId || '', familyId);
      }
    }
  }

  const isOfflinePatient = String(patientId).startsWith('OFF-PAT-');
  const headOfOfflineFam = isHead && String(familyId).startsWith('OFF-FAM-');

  if (isOfflinePatient && !headOfOfflineFam) {
    await removeSyncOperationsWhere(
      (op) =>
        op.clientPatientId === patientId ||
        op.targetId === patientId ||
        op.payload?.patientId === patientId
    );
  } else {
    await enqueueSyncOperation({
      opType: 'DELETE_PATIENT',
      targetId: patientId,
    });
  }

  return {
    success: true,
    offline: true,
    message: `Patient ${existing.name} deleted offline. Will sync when online.`,
  };
};

export const offlineCreateVisit = async (payload) => {
  await ensureOfflineHydrated();
  let finalPatientId = payload.patientId;
  let finalFamilyId = payload.familyId;
  let clientPatientId = null;
  let clientFamilyId = null;

  if ((!finalPatientId || finalPatientId === 'NEW' || !finalFamilyId || finalFamilyId === 'NEW') && payload.patientName?.trim()) {
    const cleanPatName = upper(payload.patientName);
    const reqHead = upper(payload.familyHeadName);

    if (finalFamilyId === 'UNLINKED' || (!reqHead && (!finalFamilyId || finalFamilyId === 'NEW'))) {
      const existingInd = patientCache.find(
        (p) => !p.familyId && upper(p.name) === cleanPatName
      );
      if (existingInd) {
        finalPatientId = existingInd.patientId;
        finalFamilyId = '';
      } else {
        const res = await offlineAddPatientMember(
          {
            familyId: 'UNLINKED',
            name: cleanPatName,
            age: payload.age,
            dob: payload.dob,
            gender: payload.gender,
            phone: payload.phone,
            houseNo: payload.houseNo,
            area: payload.area,
            allergies: payload.allergies,
          },
          true
        );
        finalPatientId = res.patient.patientId;
        clientPatientId = res.patient.patientId;
        finalFamilyId = '';
      }
    } else if (finalFamilyId && finalFamilyId !== 'NEW') {
      const existingMember = patientCache.find(
        (p) => p.familyId === finalFamilyId && upper(p.name) === cleanPatName
      );
      if (existingMember) {
        finalPatientId = existingMember.patientId;
      } else {
        const res = await offlineAddPatientMember(
          {
            familyId: finalFamilyId,
            name: cleanPatName,
            age: payload.age,
            dob: payload.dob,
            gender: payload.gender,
            phone: payload.phone,
            houseNo: payload.houseNo,
            area: payload.area,
            allergies: payload.allergies,
          },
          true
        );
        finalPatientId = res.patient.patientId;
        clientPatientId = res.patient.patientId;
      }
    } else {
      const existingFam = getMergedFamilies().find((f) => upper(f.headName) === reqHead);
      if (existingFam) {
        finalFamilyId = existingFam.familyId;
        const memberRes = await offlineAddPatientMember(
          {
            familyId: finalFamilyId,
            name: cleanPatName,
            age: payload.age,
            dob: payload.dob,
            gender: payload.gender,
            phone: payload.phone,
            houseNo: payload.houseNo,
            area: payload.area,
            allergies: payload.allergies,
          },
          true
        );
        finalPatientId = memberRes.patient.patientId;
        clientPatientId = memberRes.patient.patientId;
      } else {
        const isSelfHead = reqHead === cleanPatName;
        const famRes = await offlineRegisterFamilyHead(
          {
            headName: reqHead,
            age: isSelfHead ? payload.age : '',
            dob: isSelfHead ? payload.dob : '',
            gender: isSelfHead ? payload.gender : '',
            phone: payload.phone,
            houseNo: payload.houseNo,
            area: payload.area,
            allergies: isSelfHead ? payload.allergies : [],
          },
          true
        );
        finalFamilyId = famRes.family.familyId;
        clientFamilyId = famRes.family.familyId;

        if (isSelfHead) {
          finalPatientId = famRes.patient.patientId;
          clientPatientId = famRes.patient.patientId;
        } else {
          const memberRes = await offlineAddPatientMember(
            {
              familyId: finalFamilyId,
              name: cleanPatName,
              age: payload.age,
              dob: payload.dob,
              gender: payload.gender,
              phone: payload.phone,
              houseNo: payload.houseNo,
              area: payload.area,
              allergies: payload.allergies,
            },
            true
          );
          finalPatientId = memberRes.patient.patientId;
          clientPatientId = memberRes.patient.patientId;
        }
      }
    }
  }

  const patObj = patientCache.find((p) => p.patientId === finalPatientId);
  if (!finalFamilyId && patObj?.familyId) {
    finalFamilyId = patObj.familyId;
  }

  const tempVisitId = makeTempId('OFF-VIS-');
  const nowIso = new Date().toISOString();
  const numCharge = Math.max(0, Number(payload.charge) || 0);
  const numReceived = Math.max(0, Number(payload.received) || 0);
  const numDue = Math.max(0, numCharge - numReceived);

  const compList = Array.isArray(payload.complaintList) && payload.complaintList.length > 0
    ? payload.complaintList.map(upper).filter(Boolean)
    : (payload.complaint ? String(payload.complaint).split(',').map(upper).filter(Boolean) : []);

  const invList = Array.isArray(payload.investigationList) ? payload.investigationList : [];

  const visit = {
    _id: tempVisitId,
    patientId: finalPatientId,
    familyId: finalFamilyId || '',
    patientName: payload.patientName || patObj?.name || 'Patient',
    visitDate: payload.visitDate || nowIso.split('T')[0],
    bp: upper(payload.bp),
    sugar: upper(payload.sugar),
    other: upper(payload.other),
    reference: upper(payload.reference),
    investigationList: invList,
    investigation: upper(payload.investigation) || invList.map((i) => i?.reportType || '').filter(Boolean).join(', '),
    complaintList: compList,
    complaint: upper(payload.complaint) || compList.join(', '),
    treatments: Array.isArray(payload.treatments) ? payload.treatments : [],
    prescriptions: Array.isArray(payload.prescriptions) ? payload.prescriptions : [],
    dietary: upper(payload.dietary),
    ipdDetails: Array.isArray(payload.ipdDetails) ? payload.ipdDetails : [],
    charge: numCharge,
    received: numReceived,
    due: numDue,
    labReport: payload.labReport || null,
    isOfflinePending: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const visitNet = numCharge - numReceived;
  visitsCache.unshift(visit);
  await idbPutMany('visits', [visit]);
  const dues = await recalculateLocalDues(finalPatientId, finalFamilyId || '', {
    patNetDelta: visitNet,
    famNetDelta: visitNet,
  });

  await enqueueSyncOperation({
    opType: 'CREATE_VISIT',
    clientVisitId: tempVisitId,
    clientPatientId,
    clientFamilyId,
    payload: {
      ...payload,
      patientId: finalPatientId,
      familyId: finalFamilyId || '',
      visitDate: visit.visitDate,
      createdAt: nowIso,
    },
  });

  return {
    success: true,
    offline: true,
    message: 'Visit saved offline. Will sync automatically when online.',
    visit: formatOfflineVisit(visit),
    ...dues,
  };
};

export const offlineUpdateVisit = async (id, payload) => {
  await ensureOfflineHydrated();
  const idx = visitsCache.findIndex((v) => String(v._id) === String(id));
  if (idx === -1) {
    throw new Error('Visit not found in offline cache.');
  }

  const existing = visitsCache[idx];
  const oldNet = (Number(existing.charge) || 0) - (Number(existing.received) || 0);
  const numCharge = payload.charge !== undefined ? Math.max(0, Number(payload.charge) || 0) : (Number(existing.charge) || 0);
  const numReceived = payload.received !== undefined ? Math.max(0, Number(payload.received) || 0) : (Number(existing.received) || 0);
  const newNet = numCharge - numReceived;
  const compList = payload.complaintList !== undefined
    ? (Array.isArray(payload.complaintList) ? payload.complaintList.map(upper).filter(Boolean) : existing.complaintList)
    : existing.complaintList;
  const invList = payload.investigationList !== undefined ? payload.investigationList : existing.investigationList;

  const editedIso = new Date().toISOString();
  const updated = {
    ...existing,
    ...payload,
    _id: existing._id,
    complaintList: compList,
    complaint: payload.complaint !== undefined ? upper(payload.complaint) : (compList || []).join(', '),
    investigationList: invList,
    investigation: payload.investigation !== undefined
      ? upper(payload.investigation)
      : (invList || []).map((i) => (typeof i === 'string' ? i : i?.reportType || '')).filter(Boolean).join(', '),
    charge: numCharge,
    received: numReceived,
    due: Math.max(0, numCharge - numReceived),
    isEdited: true,
    editedAt: editedIso,
    updatedAt: editedIso,
  };

  visitsCache[idx] = updated;
  await idbPutMany('visits', [updated]);
  const dues = await recalculateLocalDues(updated.patientId, updated.familyId || existing.familyRef?.familyId || '', {
    patNetDelta: newNet - oldNet,
    famNetDelta: newNet - oldNet,
  });

  await enqueueSyncOperation({
    opType: 'UPDATE_VISIT',
    targetId: String(existing._id),
    payload: {
      ...payload,
      editedAt: editedIso,
      updatedAt: editedIso,
    },
  });

  return {
    success: true,
    offline: true,
    visit: formatOfflineVisit(updated),
    ...dues,
  };
};

export const offlineDeleteVisit = async (id, password = null) => {
  await ensureOfflineHydrated();
  if (password !== null) {
    const ok = await verifyOfflinePasswordOnly(password);
    if (!ok) {
      const err = new Error('Incorrect doctor password. Deletion denied.');
      err.response = { status: 401, data: { success: false, message: err.message } };
      throw err;
    }
  }

  const strId = String(id);
  const existing = visitsCache.find((v) => String(v._id) === strId);
  const oldNet = existing ? (Number(existing.charge) || 0) - (Number(existing.received) || 0) : 0;
  visitsCache = visitsCache.filter((v) => String(v._id) !== strId);
  await idbDeleteMany('visits', [strId]);

  const dues = existing
    ? await recalculateLocalDues(existing.patientId, existing.familyId || existing.familyRef?.familyId || '', {
        patNetDelta: -oldNet,
        famNetDelta: -oldNet,
      })
    : { totalDue: 0, deposit: 0, familyDue: 0, familyDeposit: 0, patientDue: 0, patientDeposit: 0, famDue: 0, famDeposit: 0 };

  if (strId.startsWith('OFF-VIS-')) {
    await removeSyncOperationsWhere(
      (op) => op.clientVisitId === strId || op.targetId === strId
    );
  } else {
    await removeSyncOperationsWhere((op) => op.targetId === strId);
    await enqueueSyncOperation({
      opType: 'DELETE_VISIT',
      targetId: strId,
    });
  }

  return {
    success: true,
    offline: true,
    message: 'Visit record deleted offline. Will sync when online.',
    totalDue: dues.patientDue,
    deposit: dues.patientDeposit,
    familyDue: dues.famDue,
    familyDeposit: dues.famDeposit,
  };
};

// --- Shared Offline Cut Master & Expense Master Helpers ---

const filterFinanceRecords = (list, params = {}, nameField = 'centerName') => {
  const { period = 'all', date, centerName, companyName, category, status, from, to, search, limit = 50000 } = params;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  let startDate = from || '';
  let endDate = to || '';
  if (!startDate && !endDate && period !== 'all') {
    if (period === 'custom' && date) {
      startDate = date;
      endDate = date;
    } else if (period === 'yesterday') {
      const y = new Date();
      y.setDate(y.getDate() - 1);
      const yStr = `${y.getFullYear()}-${pad(y.getMonth() + 1)}-${pad(y.getDate())}`;
      startDate = yStr;
      endDate = yStr;
    } else if (period === 'thismonth') {
      startDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
      endDate = todayStr;
    } else if (period === 'today') {
      startDate = todayStr;
      endDate = todayStr;
    }
  }

  const nameFilter = upper(centerName || companyName);
  const catFilter = upper(category);
  const searchFilter = upper(search);

  return [...list]
    .filter((item) => {
      const d = String(item.date || '').slice(0, 10);
      if (startDate && d < startDate) return false;
      if (endDate && d > endDate) return false;
      if (nameFilter && !nameFilter.includes('ALL') && !upper(item[nameField]).includes(nameFilter)) return false;
      if (catFilter && !catFilter.includes('ALL') && !upper(item.category).includes(catFilter)) return false;
      if ((status === 'Paid' || status === 'Unpaid') && item.status !== status) return false;
      if (searchFilter) {
        const hay = `${item[nameField] || ''} ${item.category || ''} ${item.description || ''} ${item.reference || ''}`.toUpperCase();
        if (!hay.includes(searchFilter)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const db = String(b.date || '');
      const da = String(a.date || '');
      if (db !== da) return db.localeCompare(da);
      return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
    })
    .slice(0, Number(limit) || 50000);
};

const computeFinanceSummary = (list, groupField) => {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const mStart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;

  const todayList = list.filter((x) => x.date === todayStr);
  const monthList = list.filter((x) => x.date >= mStart && x.date <= todayStr);
  const sumAmt = (arr) => arr.reduce((s, x) => s + (Number(x.amount) || 0), 0);

  const breakdown = {};
  monthList.forEach((x) => {
    const key = x[groupField] || 'OTHER';
    breakdown[key] = (breakdown[key] || 0) + (Number(x.amount) || 0);
  });

  return {
    todayTotal: sumAmt(todayList),
    monthTotal: sumAmt(monthList),
    overallTotal: sumAmt(list),
    paidTotal: sumAmt(list.filter((x) => x.status === 'Paid')),
    unpaidTotal: sumAmt(list.filter((x) => x.status !== 'Paid')),
    todayCount: todayList.length,
    monthCount: monthList.length,
    breakdown,
  };
};

// --- Cut Master Offline APIs ---

export const offlineGetCuts = async (params = {}) => {
  await ensureOfflineHydrated();
  const cuts = filterFinanceRecords(cutsCache, params, 'centerName');
  const paidAmount = cuts.filter((c) => c.status === 'Paid').reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const unpaidAmount = cuts.filter((c) => c.status !== 'Paid').reduce((s, c) => s + (Number(c.amount) || 0), 0);
  const totalAmount = paidAmount + unpaidAmount;
  return {
    success: true,
    offline: true,
    count: cuts.length,
    totalEntries: cuts.length,
    paidAmount,
    unpaidAmount,
    totalAmount,
    totalIncome: totalAmount,
    cuts,
  };
};

export const offlineGetCutSummary = async () => {
  await ensureOfflineHydrated();
  const { breakdown, ...rest } = computeFinanceSummary(cutsCache, 'centerName');
  return { success: true, offline: true, summary: { ...rest, centerBreakdown: breakdown } };
};

export const offlineCreateCut = async (payload) => {
  await ensureOfflineHydrated();
  const cleanCenter = upper(payload.companyName || payload.centerName);
  const numAmount = Math.max(0, Number(payload.amount) || 0);
  if (!cleanCenter) throw new Error('Company / Source name is required');
  if (numAmount <= 0) throw new Error('A valid cut amount greater than 0 is required');

  const nowIso = new Date().toISOString();
  const cut = {
    _id: makeTempId('OFF-CUT-'),
    date: payload.date || nowIso.split('T')[0],
    centerName: cleanCenter,
    category: upper(payload.category || 'EXTRA INCOME'),
    amount: numAmount,
    status: payload.status === 'Unpaid' ? 'Unpaid' : 'Paid',
    reference: String(payload.reference || '').trim(),
    isOfflinePending: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  cutsCache.unshift(cut);
  await idbPutMany('cuts', [cut]);
  await addLocalMasterItem('cut_company', cleanCenter);
  await enqueueSyncOperation({
    opType: 'CREATE_CUT',
    clientCutId: cut._id,
    payload: {
      ...payload,
      date: cut.date,
      createdAt: nowIso,
    },
  });

  return { success: true, offline: true, message: 'Cut income recorded offline.', cut };
};

export const offlineUpdateCut = async (id, payload) => {
  await ensureOfflineHydrated();
  const idx = cutsCache.findIndex((c) => String(c._id) === String(id));
  if (idx === -1) throw new Error('Cut entry not found in offline cache');

  const existing = cutsCache[idx];
  const updated = {
    ...existing,
    ...payload,
    centerName: payload.centerName !== undefined ? upper(payload.centerName) : existing.centerName,
    category: payload.category !== undefined ? upper(payload.category) : existing.category,
    amount: payload.amount !== undefined ? Math.max(0, Number(payload.amount) || existing.amount) : existing.amount,
    status: payload.status !== undefined ? (payload.status === 'Paid' ? 'Paid' : 'Unpaid') : existing.status,
    updatedAt: new Date().toISOString(),
  };

  cutsCache[idx] = updated;
  await idbPutMany('cuts', [updated]);
  await enqueueSyncOperation({ opType: 'UPDATE_CUT', targetId: String(id), payload });

  return { success: true, offline: true, cut: updated };
};

export const offlineDeleteCut = async (id) => {
  await ensureOfflineHydrated();
  const strId = String(id);
  cutsCache = cutsCache.filter((c) => String(c._id) !== strId);
  await idbDeleteMany('cuts', [strId]);

  if (strId.startsWith('OFF-CUT-')) {
    await removeSyncOperationsWhere((op) => op.clientCutId === strId || op.targetId === strId);
  } else {
    await removeSyncOperationsWhere((op) => op.targetId === strId);
    await enqueueSyncOperation({ opType: 'DELETE_CUT', targetId: strId });
  }
  return { success: true, offline: true, message: 'Cut entry deleted offline.' };
};

// --- Expense Master Offline APIs ---

export const offlineGetExpenses = async (params = {}) => {
  await ensureOfflineHydrated();
  const expenses = filterFinanceRecords(expensesCache, params, 'companyName');
  const paidAmount = expenses.filter((e) => e.status === 'Paid').reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const unpaidAmount = expenses.filter((e) => e.status !== 'Paid').reduce((s, e) => s + (Number(e.amount) || 0), 0);
  const totalExpense = paidAmount + unpaidAmount;
  return {
    success: true,
    offline: true,
    count: expenses.length,
    totalEntries: expenses.length,
    paidAmount,
    unpaidAmount,
    totalExpense,
    totalAmount: totalExpense,
    expenses,
  };
};

export const offlineGetExpenseSummary = async () => {
  await ensureOfflineHydrated();
  const { breakdown, ...rest } = computeFinanceSummary(expensesCache, 'category');
  return { success: true, offline: true, summary: { ...rest, categoryBreakdown: breakdown } };
};

export const offlineCreateExpense = async (payload) => {
  await ensureOfflineHydrated();
  const cleanCategory = upper(payload.category);
  const cleanCompany = upper(payload.companyName);
  const numAmount = Math.max(0, Number(payload.amount) || 0);
  if (!cleanCategory) throw new Error('Expense category is required');
  if (numAmount <= 0) throw new Error('A valid expense amount greater than 0 is required');

  const nowIso = new Date().toISOString();
  const expense = {
    _id: makeTempId('OFF-EXP-'),
    date: payload.date || nowIso.split('T')[0],
    companyName: cleanCompany,
    category: cleanCategory,
    amount: numAmount,
    status: payload.status === 'Paid' ? 'Paid' : 'Unpaid',
    description: String(payload.description || '').trim(),
    isOfflinePending: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  expensesCache.unshift(expense);
  await idbPutMany('expenses', [expense]);
  if (cleanCompany) {
    await addLocalMasterItem('expense_company', cleanCompany, cleanCategory);
  }
  await enqueueSyncOperation({
    opType: 'CREATE_EXPENSE',
    clientExpenseId: expense._id,
    payload: {
      ...payload,
      date: expense.date,
      createdAt: nowIso,
    },
  });

  return { success: true, offline: true, message: 'Expense recorded offline.', expense };
};

export const offlineUpdateExpense = async (id, payload) => {
  await ensureOfflineHydrated();
  const idx = expensesCache.findIndex((e) => String(e._id) === String(id));
  if (idx === -1) throw new Error('Expense entry not found in offline cache');

  const existing = expensesCache[idx];
  const updated = {
    ...existing,
    ...payload,
    companyName: payload.companyName !== undefined ? upper(payload.companyName) : existing.companyName,
    category: payload.category !== undefined ? upper(payload.category) : existing.category,
    amount: payload.amount !== undefined ? Math.max(0, Number(payload.amount) || existing.amount) : existing.amount,
    status: payload.status !== undefined ? (payload.status === 'Paid' ? 'Paid' : 'Unpaid') : existing.status,
    updatedAt: new Date().toISOString(),
  };

  expensesCache[idx] = updated;
  await idbPutMany('expenses', [updated]);
  await enqueueSyncOperation({ opType: 'UPDATE_EXPENSE', targetId: String(id), payload });

  return { success: true, offline: true, expense: updated };
};

export const offlineDeleteExpense = async (id) => {
  await ensureOfflineHydrated();
  const strId = String(id);
  expensesCache = expensesCache.filter((e) => String(e._id) !== strId);
  await idbDeleteMany('expenses', [strId]);

  if (strId.startsWith('OFF-EXP-')) {
    await removeSyncOperationsWhere((op) => op.clientExpenseId === strId || op.targetId === strId);
  } else {
    await removeSyncOperationsWhere((op) => op.targetId === strId);
    await enqueueSyncOperation({ opType: 'DELETE_EXPENSE', targetId: strId });
  }
  return { success: true, offline: true, message: 'Expense entry deleted offline.' };
};

// --- Sync Execution & ID Remapping ---

let isSyncing = false;

const applyIdMapLocally = async (idMap) => {
  if (!idMap) return;
  const famMap = idMap.families || {};
  const patMap = idMap.patients || {};
  const visMap = idMap.visits || {};
  const cutMap = idMap.cuts || {};
  const expMap = idMap.expenses || {};
  const mdMap = idMap.masterData || {};

  let patChanged = false;
  const nextPatients = patientCache.map((p) => {
    const pReal = patMap[p.patientId] || patMap[p._id];
    const fReal = famMap[p.familyId];
    if (!pReal && !fReal) return p;
    patChanged = true;
    return {
      ...p,
      _id: pReal?._id || p._id,
      patientId: pReal?.patientId || p.patientId,
      familyId: pReal?.familyId ?? fReal?.familyId ?? p.familyId,
      family: p.family
        ? { ...p.family, familyId: fReal?.familyId || pReal?.familyId || p.family.familyId }
        : p.family,
      isOfflinePending: false,
    };
  });
  if (patChanged) {
    replaceAllCachedPatients(nextPatients);
  }

  for (let i = 0; i < familiesCache.length; i++) {
    const f = familiesCache[i];
    const fReal = famMap[f.familyId];
    if (fReal) {
      familiesCache[i] = {
        ...f,
        _id: fReal._id || f._id,
        familyId: fReal.familyId || f.familyId,
        isOfflinePending: false,
      };
    }
  }
  await idbPutMany('families', familiesCache, true);

  for (let i = 0; i < visitsCache.length; i++) {
    const v = visitsCache[i];
    const vReal = visMap[String(v._id)];
    const pReal = patMap[v.patientId];
    const fReal = famMap[v.familyId];
    if (vReal || pReal || fReal) {
      visitsCache[i] = {
        ...v,
        _id: vReal?._id || v._id,
        patientId: vReal?.patientId || pReal?.patientId || v.patientId,
        familyId: vReal?.familyId ?? pReal?.familyId ?? fReal?.familyId ?? v.familyId,
        isOfflinePending: false,
      };
    }
  }
  await idbPutMany('visits', visitsCache, true);

  for (let i = 0; i < cutsCache.length; i++) {
    const c = cutsCache[i];
    const cReal = cutMap[String(c._id)];
    if (cReal) cutsCache[i] = { ...c, _id: cReal._id || c._id, isOfflinePending: false };
  }
  await idbPutMany('cuts', cutsCache, true);

  for (let i = 0; i < expensesCache.length; i++) {
    const e = expensesCache[i];
    const eReal = expMap[String(e._id)];
    if (eReal) expensesCache[i] = { ...e, _id: eReal._id || e._id, isOfflinePending: false };
  }
  await idbPutMany('expenses', expensesCache, true);

  for (const [mType, arr] of Object.entries(masterDataStoreCache)) {
    let mdChanged = false;
    const nextArr = (arr || []).map((item) => {
      const mReal = mdMap[String(item._id)];
      if (!mReal) return item;
      mdChanged = true;
      return { ...item, _id: mReal._id || item._id, isOfflinePending: false };
    });
    if (mdChanged) {
      masterDataStoreCache[mType] = nextArr;
      await idbPutMany('masterData', [{ type: mType, items: nextArr }]);
      if (typeof window !== 'undefined' && window.masterDataCache) {
        window.masterDataCache[mType] = nextArr;
      }
    }
  }

  for (const op of syncQueueCache) {
    if (op.targetId && famMap[op.targetId]) op.targetId = famMap[op.targetId].familyId;
    if (op.targetId && patMap[op.targetId]) op.targetId = patMap[op.targetId].patientId;
    if (op.targetId && visMap[op.targetId]) op.targetId = visMap[op.targetId]._id;
    if (op.targetId && cutMap[op.targetId]) op.targetId = cutMap[op.targetId]._id;
    if (op.targetId && expMap[op.targetId]) op.targetId = expMap[op.targetId]._id;
    if (op.targetId && mdMap[op.targetId]) op.targetId = mdMap[op.targetId]._id;
    if (op.payload) {
      if (op.payload.familyId && famMap[op.payload.familyId]) {
        op.payload.familyId = famMap[op.payload.familyId].familyId;
      }
      if (op.payload.patientId && patMap[op.payload.patientId]) {
        op.payload.patientId = patMap[op.payload.patientId].patientId;
      }
    }
  }
  await idbPutMany('syncQueue', syncQueueCache);
};

export const syncPendingQueue = async (sendBatchFn) => {
  await ensureOfflineHydrated();
  if (isSyncing) return { skipped: true, syncedCount: 0, remainingCount: getPendingSyncCount() };

  const pending = syncQueueCache.filter((op) => op.status !== 'synced');
  if (pending.length === 0) {
    return { skipped: false, syncedCount: 0, remainingCount: 0 };
  }

  isSyncing = true;
  emitSyncEvent('cms_sync_status_changed', { syncing: true, pendingCount: pending.length });

  try {
    const res = await sendBatchFn(pending);
    if (!res?.success) {
      throw new Error(res?.message || 'Sync batch failed');
    }

    await applyIdMapLocally(res.idMap);

    let syncedCount = 0;
    const errors = [];
    const syncedIds = [];
    for (const r of res.results || []) {
      if (r.status === 'synced' || r.status === 'already_synced') {
        syncedCount += 1;
        syncedIds.push(r.clientSyncId);
      } else if (r.status === 'error') {
        errors.push(r);
        const item = syncQueueCache.find((q) => q.clientSyncId === r.clientSyncId);
        if (item) {
          item.status = 'error';
          item.error = r.message || 'Sync error';
          await idbPutMany('syncQueue', [item]);
        }
      }
    }

    if (syncedIds.length > 0) {
      const syncedSet = new Set(syncedIds);
      syncQueueCache = syncQueueCache.filter((q) => !syncedSet.has(q.clientSyncId));
      await idbDeleteMany('syncQueue', syncedIds);
    }

    const remainingCount = getPendingSyncCount();
    emitSyncEvent('cms_sync_status_changed', {
      syncing: false,
      syncedCount,
      remainingCount,
      errors,
    });

    return { skipped: false, syncedCount, remainingCount, errors };
  } finally {
    isSyncing = false;
    emitSyncEvent('cms_sync_status_changed', {
      syncing: false,
      pendingCount: getPendingSyncCount(),
    });
  }
};

// --- Offline Due Collection & Offline Reports ---

export const offlineCollectDue = async (payload = {}) => {
  await ensureOfflineHydrated();
  const { patientId, amount, paymentMode = 'Cash', notes = '' } = payload;
  if (!patientId) {
    throw new Error('Patient ID is required');
  }
  const numAmount = Math.max(0, Number(amount) || 0);
  if (numAmount <= 0) {
    throw new Error('A valid collection amount greater than 0 is required');
  }

  const patient = patientCache.find((p) => p.patientId === patientId);
  if (!patient) {
    throw new Error('Patient record not found in offline cache');
  }

  const nowIso = new Date().toISOString();
  const visitDate = payload.visitDate || nowIso.split('T')[0];
  const modeUpper = String(paymentMode || 'Cash').toUpperCase();
  const cleanNotes = notes ? String(notes).trim() : '';
  const refString = `DUE COLLECTION (${modeUpper})${cleanNotes ? ' - ' + cleanNotes : ''}`;

  const tempVisitId = makeTempId('OFF-VIS-');
  const visit = {
    _id: tempVisitId,
    patientId: patient.patientId,
    familyId: patient.familyId || '',
    patientName: patient.name || 'Patient',
    visitDate,
    bp: '',
    sugar: '',
    other: '',
    reference: refString,
    treatments: [],
    prescriptions: [],
    dietary: '',
    ipdDetails: [],
    charge: 0,
    received: numAmount,
    due: -numAmount,
    isOfflinePending: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  // Settle due on unpaid visits (oldest first) without altering received so balance math stays exact
  let remainingToSettle = numAmount;
  const settledUpdates = [];
  const unpaidVisits = visitsCache
    .filter((v) => v.patientId === patient.patientId && Number(v.charge || 0) > 0)
    .sort((a, b) => {
      const da = String(a.visitDate || '');
      const db = String(b.visitDate || '');
      if (da !== db) return da.localeCompare(db);
      return new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
    });

  for (const uv of unpaidVisits) {
    if (remainingToSettle <= 0) break;
    const currentVisitDue = Math.max(
      0,
      uv.due !== undefined && uv.due !== null
        ? Number(uv.due)
        : (Number(uv.charge || 0) - Number(uv.received || 0))
    );
    if (currentVisitDue > 0) {
      const deducted = Math.min(remainingToSettle, currentVisitDue);
      uv.due = Math.max(0, currentVisitDue - deducted);
      remainingToSettle -= deducted;
      settledUpdates.push(uv);
    }
  }

  visitsCache.unshift(visit);
  await idbPutMany('visits', [visit, ...settledUpdates]);

  const dues = await recalculateLocalDues(patient.patientId, patient.familyId || '', {
    patNetDelta: -numAmount,
    famNetDelta: -numAmount,
  });

  await enqueueSyncOperation({
    opType: 'COLLECT_DUE',
    clientVisitId: tempVisitId,
    payload: {
      patientId: patient.patientId,
      familyId: patient.familyId || '',
      amount: numAmount,
      paymentMode,
      notes: cleanNotes,
      visitDate,
      createdAt: nowIso,
    },
  });

  return {
    success: true,
    offline: true,
    message: `₹${numAmount.toLocaleString('en-IN')} collected offline. Will sync when online.`,
    visit: formatOfflineVisit(visit),
    ...dues,
  };
};

export const offlineGetDueReport = async (params = {}) => {
  await ensureOfflineHydrated();
  const { search = '', minDue = 0, area = '' } = params;
  const minVal = Number(minDue) || 0;
  const q = String(search || '').trim().toUpperCase();
  const areaQ = String(area || '').trim().toUpperCase();

  const famMap = new Map(getMergedFamilies().map((f) => [f.familyId, f]));
  const lastVisitMap = new Map();
  for (const v of visitsCache) {
    if (!v?.patientId || !v?.visitDate) continue;
    const prev = lastVisitMap.get(v.patientId);
    if (!prev || String(v.visitDate) > prev) {
      lastVisitMap.set(v.patientId, String(v.visitDate));
    }
  }

  let patientsWithDue = (patientCache || []).filter((p) => Number(p?.totalDue || 0) > minVal);
  if (q) {
    patientsWithDue = patientsWithDue.filter((p) => {
      const hay = `${p.name || ''} ${p.patientId || ''} ${p.familyId || ''} ${p.phone || ''}`.toUpperCase();
      return hay.includes(q);
    });
  }
  if (areaQ) {
    patientsWithDue = patientsWithDue.filter((p) =>
      String(p.area || p.family?.area || '').toUpperCase().includes(areaQ)
    );
  }
  patientsWithDue.sort((a, b) => Number(b.totalDue || 0) - Number(a.totalDue || 0));

  let totalOutstanding = 0;
  const famIds = new Set();
  const reportData = patientsWithDue.map((p) => {
    totalOutstanding += Number(p.totalDue || 0);
    if (p.familyId) famIds.add(p.familyId);
    const fam = p.familyId ? famMap.get(p.familyId) : null;
    return {
      ...p,
      familyHeadName: fam?.headName || p.family?.headName || p.name,
      familyDue: fam?.familyDue ?? p.family?.familyDue ?? p.totalDue ?? 0,
      lastVisitDate: lastVisitMap.get(p.patientId) || 'No visit recorded',
    };
  });

  return {
    success: true,
    offline: true,
    summary: {
      totalOutstandingDue: totalOutstanding,
      patientsWithDueCount: reportData.length,
      familiesWithDueCount: famIds.size,
    },
    data: reportData,
  };
};

export const offlineGetDailyCollectionsReport = async (params = {}) => {
  await ensureOfflineHydrated();
  const { date, startDate, endDate, status } = params;
  const todayStr = new Date().toISOString().split('T')[0];

  let list = visitsCache.filter((v) => {
    const d = String(v.visitDate || '').slice(0, 10);
    if (startDate && endDate) return d >= startDate && d <= endDate;
    if (date) return d === date;
    return d === todayStr;
  });

  if (status === 'paid') list = list.filter((v) => Number(v.due || 0) === 0);
  else if (status === 'due') list = list.filter((v) => Number(v.due || 0) > 0);

  const { patMap, famMap } = buildPatientAndFamilyMaps();
  const formatted = list
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .map((v) => formatOfflineVisit(v, patMap, famMap));

  let totalCharge = 0;
  let totalReceived = 0;
  formatted.forEach((v) => {
    totalCharge += Number(v.charge) || 0;
    totalReceived += Number(v.received) || 0;
  });
  const totalDue = Math.max(0, totalCharge - totalReceived);

  return {
    success: true,
    offline: true,
    summary: {
      totalTransactions: formatted.length,
      totalCharge,
      totalReceived,
      totalDue,
      collectionRate: totalCharge > 0 ? Math.round((totalReceived / totalCharge) * 100) : 100,
    },
    data: formatted,
  };
};

export const offlineGetMonthlyIncomeReport = async (params = {}) => {
  await ensureOfflineHydrated();
  const year = Number(params.year || new Date().getFullYear());
  const month = params.month;
  const startStr = `${year}-01-01`;
  const endStr = `${year}-12-31`;
  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  const monthlyData = {};
  for (let i = 1; i <= 12; i++) {
    const mStr = String(i).padStart(2, '0');
    monthlyData[mStr] = {
      monthKey: `${year}-${mStr}`,
      monthNum: i,
      monthName: monthNames[i - 1],
      year,
      visitsCount: 0,
      totalCharge: 0,
      totalReceived: 0,
      totalDue: 0,
    };
  }

  let grandCharge = 0;
  let grandReceived = 0;
  let grandDue = 0;

  visitsCache.forEach((v) => {
    const vd = String(v.visitDate || '').slice(0, 10);
    if (vd < startStr || vd > endStr) return;
    const vMonth = vd.split('-')[1];
    if (vMonth && monthlyData[vMonth]) {
      monthlyData[vMonth].visitsCount += 1;
      monthlyData[vMonth].totalCharge += Number(v.charge) || 0;
      monthlyData[vMonth].totalReceived += Number(v.received) || 0;
      if ((Number(v.due) || 0) > 0) {
        monthlyData[vMonth].totalDue += Number(v.due) || 0;
        grandDue += Number(v.due) || 0;
      }
      grandCharge += Number(v.charge) || 0;
      grandReceived += Number(v.received) || 0;
    }
  });

  let monthsList = Object.values(monthlyData);
  if (month) {
    monthsList = monthsList.filter((m) => m.monthNum === Number(month));
  }

  return {
    success: true,
    offline: true,
    year,
    summary: {
      totalVisits: monthsList.reduce((s, m) => s + m.visitsCount, 0),
      totalCharge: grandCharge,
      totalReceived: grandReceived,
      totalDue: grandDue,
      averagePerMonth: Math.round(grandReceived / 12),
    },
    data: monthsList,
  };
};

export const offlineGetDashboardSummary = async (params = {}) => {
  await ensureOfflineHydrated();
  const { period = 'today', date: customDate } = params;
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  let startDate = todayStr;
  let endDate = todayStr;
  let periodKey = String(period || 'today').toLowerCase();
  let periodLabel = 'Today';

  if (customDate && String(customDate).trim()) {
    startDate = String(customDate).trim();
    endDate = startDate;
    periodKey = 'custom';
    periodLabel = startDate;
  } else if (periodKey === 'yesterday') {
    const yDate = new Date();
    yDate.setDate(yDate.getDate() - 1);
    startDate = `${yDate.getFullYear()}-${pad(yDate.getMonth() + 1)}-${pad(yDate.getDate())}`;
    endDate = startDate;
    periodLabel = 'Yesterday';
  } else if (periodKey === 'last7days') {
    const d7 = new Date();
    d7.setDate(d7.getDate() - 6);
    startDate = `${d7.getFullYear()}-${pad(d7.getMonth() + 1)}-${pad(d7.getDate())}`;
    endDate = todayStr;
    periodLabel = 'Last 7 Days';
  } else if (periodKey === 'thismonth') {
    startDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`;
    endDate = todayStr;
    periodLabel = 'This Month';
  } else {
    periodKey = 'today';
  }

  const periodVisits = visitsCache.filter((v) => v.visitDate >= startDate && v.visitDate <= endDate);
  const todayVisits = visitsCache.filter((v) => v.visitDate === todayStr);
  const sum = (arr, k) => arr.reduce((s, x) => s + (Number(x?.[k]) || 0), 0);

  const periodCharge = sum(periodVisits, 'charge');
  let periodReceived = sum(periodVisits, 'received');
  const periodDue = periodVisits.reduce((s, v) => s + Math.max(0, Number(v.due) || 0), 0);
  const todayCharge = sum(todayVisits, 'charge');
  let todayReceived = sum(todayVisits, 'received');
  const todayDue = todayVisits.reduce((s, v) => s + Math.max(0, Number(v.due) || 0), 0);

  const todayCutIncome = sum(cutsCache.filter((c) => c.date === todayStr), 'amount');
  const periodCutIncome = sum(cutsCache.filter((c) => c.date >= startDate && c.date <= endDate), 'amount');
  const todayExpense = sum(expensesCache.filter((e) => e.date === todayStr), 'amount');
  const periodExpense = sum(expensesCache.filter((e) => e.date >= startDate && e.date <= endDate), 'amount');

  todayReceived += todayCutIncome;
  periodReceived += periodCutIncome;

  const overallDue = (patientCache || []).reduce((s, p) => s + Math.max(0, Number(p?.totalDue) || 0), 0);
  const { patMap, famMap } = buildPatientAndFamilyMaps();

  return {
    success: true,
    offline: true,
    filter: { period: periodKey, periodLabel, startDate, endDate, customDate: customDate || null },
    stats: {
      totalPatients: (patientCache || []).length,
      totalFamilies: getMergedFamilies().length,
      totalVisits: visitsCache.length,
      totalCertificates: 0,
      periodVisitsCount: periodVisits.length,
      periodCharge,
      periodReceived,
      periodDue,
      todayVisitsCount: todayVisits.length,
      todayCharge,
      todayReceived,
      todayDue,
      todayCutIncome,
      periodCutIncome,
      todayExpense,
      periodExpense,
      todayNetIncome: todayReceived - todayExpense,
      periodNetIncome: periodReceived - periodExpense,
      overallCharge: sum(visitsCache, 'charge'),
      overallReceived: sum(visitsCache, 'received') + todayCutIncome,
      overallDue,
    },
    recentVisits: periodVisits
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      .map((v) => formatOfflineVisit(v, patMap, famMap)),
    recentPatients: (patientCache || []).slice(0, 5),
    last7Days: [],
    trendData: [],
  };
};
