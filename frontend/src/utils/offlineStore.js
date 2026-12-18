import {
  patientCache,
  updateCachedPatient,
  searchPatientsInMemory,
  searchFamiliesInMemory,
  replaceAllCachedPatients,
} from './patientCache.js';

const DB_NAME = 'cms_offline_db_v1';
const DB_VERSION = 1;
const STORES = ['families', 'visits', 'masterData', 'syncQueue', 'meta'];

let dbPromise = null;
let hydrated = false;
let hydratePromise = null;

// Live in-memory mirrors for fast synchronous/offline reads
let familiesCache = [];
let visitsCache = [];
let masterDataStoreCache = {};
let syncQueueCache = [];

const upper = (v) => (v === undefined || v === null ? '' : String(v).trim().toUpperCase());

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
        if (!db.objectStoreNames.contains('families')) {
          db.createObjectStore('families', { keyPath: 'familyId' });
        }
        if (!db.objectStoreNames.contains('visits')) {
          db.createObjectStore('visits', { keyPath: '_id' });
        }
        if (!db.objectStoreNames.contains('masterData')) {
          db.createObjectStore('masterData', { keyPath: 'type' });
        }
        if (!db.objectStoreNames.contains('syncQueue')) {
          db.createObjectStore('syncQueue', { keyPath: 'clientSyncId' });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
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

const idbDelete = async (storeName, key) => {
  const db = await openDB();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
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
    const [fams, vis, masterRows, queue] = await Promise.all(
      STORES.slice(0, 4).map((s) => idbGetAll(s))
    );
    familiesCache = Array.isArray(fams) ? fams : [];
    visitsCache = Array.isArray(vis) ? vis : [];
    masterDataStoreCache = {};
    for (const row of masterRows || []) {
      if (row?.type && Array.isArray(row.items)) {
        masterDataStoreCache[row.type] = row.items;
      }
    }
    syncQueueCache = (Array.isArray(queue) ? queue : []).sort(
      (a, b) => (a.seq || 0) - (b.seq || 0)
    );
    hydrated = true;
    emitSyncEvent('cms_sync_status_changed', { pendingCount: getPendingSyncCount() });
  })();

  return hydratePromise;
};

export const getPendingSyncCount = () =>
  syncQueueCache.filter((op) => op.status !== 'synced').length;

export const getPendingSyncItems = () => [...syncQueueCache];

// --- Cache Savers (called when online API responses arrive) ---

export const cacheFamiliesList = async (families = [], replaceAll = false) => {
  await ensureOfflineHydrated();
  if (!Array.isArray(families)) return;

  if (replaceAll) {
    // Keep any unsynced offline families until sync completes
    const pendingFams = familiesCache.filter((f) => String(f.familyId || '').startsWith('OFF-FAM-'));
    const serverIds = new Set(families.map((f) => f.familyId));
    familiesCache = [
      ...pendingFams.filter((f) => !serverIds.has(f.familyId)),
      ...families,
    ];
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

export const cacheVisitsList = async (visits = [], replaceAll = false) => {
  await ensureOfflineHydrated();
  if (!Array.isArray(visits)) return;

  if (replaceAll) {
    const pendingVisits = visitsCache.filter((v) => String(v._id || '').startsWith('OFF-VIS-'));
    const serverIds = new Set(visits.map((v) => String(v._id)));
    visitsCache = [
      ...pendingVisits.filter((v) => !serverIds.has(String(v._id))),
      ...visits,
    ];
    await idbPutMany('visits', visitsCache, true);
  } else {
    const map = new Map(visitsCache.map((v) => [String(v._id), v]));
    for (const v of visits) {
      if (v?._id) map.set(String(v._id), v);
    }
    visitsCache = Array.from(map.values()).slice(0, 3000);
    await idbPutMany('visits', visits);
  }
};

export const cacheMasterItems = async (type, items = []) => {
  await ensureOfflineHydrated();
  if (!type || !Array.isArray(items)) return;
  masterDataStoreCache[type] = items;
  await idbPutMany('masterData', [{ type, items }]);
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

// --- Local Due Recalculation Helper ---

const recalculateLocalDues = async (patientId, familyId) => {
  const patVisits = visitsCache.filter((v) => v.patientId === patientId);
  const pCharge = patVisits.reduce((s, v) => s + (Number(v.charge) || 0), 0);
  const pRecv = patVisits.reduce((s, v) => s + (Number(v.received) || 0), 0);
  const pDiff = pCharge - pRecv;
  const totalDue = pDiff > 0 ? pDiff : 0;
  const deposit = pDiff < 0 ? Math.abs(pDiff) : 0;

  let famDue = 0;
  let famDeposit = 0;
  if (familyId) {
    const famMemberIds = new Set(
      patientCache.filter((p) => p.familyId === familyId).map((p) => p.patientId)
    );
    const famVisits = visitsCache.filter(
      (v) => v.familyId === familyId || famMemberIds.has(v.patientId)
    );
    const fCharge = famVisits.reduce((s, v) => s + (Number(v.charge) || 0), 0);
    const fRecv = famVisits.reduce((s, v) => s + (Number(v.received) || 0), 0);
    const fDiff = fCharge - fRecv;
    famDue = fDiff > 0 ? fDiff : 0;
    famDeposit = fDiff < 0 ? Math.abs(fDiff) : 0;

    const famIdx = familiesCache.findIndex((f) => f.familyId === familyId);
    if (famIdx !== -1) {
      familiesCache[famIdx] = {
        ...familiesCache[famIdx],
        familyDue: famDue,
        familyDeposit: famDeposit,
      };
      await idbPutMany('families', [familiesCache[famIdx]]);
    }
  }

  const cachedPat = patientCache.find((p) => p.patientId === patientId);
  if (cachedPat) {
    updateCachedPatient({
      ...cachedPat,
      totalDue,
      deposit,
      family: cachedPat.family
        ? { ...cachedPat.family, familyDue: famDue, familyDeposit: famDeposit }
        : cachedPat.family,
    });
  }

  return { patientDue: totalDue, patientDeposit: deposit, famDue, famDeposit };
};

// --- Offline Read APIs ---

const getMergedFamilies = () => {
  const byId = new Map();
  for (const f of familiesCache) {
    if (f?.familyId) byId.set(f.familyId, f);
  }
  // Backfill any families present in patientCache that aren't in familiesCache yet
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

  // Enrich with recent visits from visitsCache if missing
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

const formatOfflineVisit = (v) => {
  const pat = patientCache.find((p) => p.patientId === v.patientId);
  const fam = pat?.familyId
    ? getMergedFamilies().find((f) => f.familyId === pat.familyId) || pat.family
    : null;
  return {
    ...v,
    patientName: v.patientName || pat?.name || 'Patient',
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
  const sorted = [...list]
    .sort((a, b) => new Date(b.visitDate || b.createdAt || 0) - new Date(a.visitDate || a.createdAt || 0))
    .map(formatOfflineVisit);
  return {
    success: true,
    offline: true,
    count: sorted.length,
    data: sorted,
  };
};

export const offlineGetRecentVisits = async ({ search = '', period = 'all', date = '', limit = 150, page = 1 } = {}) => {
  await ensureOfflineHydrated();
  let list = visitsCache.map(formatOfflineVisit);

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
      const hay = `${v.patientName || ''} ${v.patientId || ''} ${v.complaint || ''} ${v.investigation || ''} ${v.reference || ''}`.toUpperCase();
      return hay.includes(q);
    });
  }

  list.sort((a, b) => new Date(b.createdAt || b.visitDate || 0) - new Date(a.createdAt || a.visitDate || 0));
  const totalCount = list.length;
  const start = (Math.max(1, page) - 1) * limit;
  const paged = list.slice(start, start + limit);

  return {
    success: true,
    offline: true,
    totalCount,
    hasMore: start + paged.length < totalCount,
    data: paged,
  };
};

export const offlineGetMasterItems = async (type = '', search = '') => {
  await ensureOfflineHydrated();
  const list = masterDataStoreCache[type] || [];
  const q = String(search || '').trim().toUpperCase();
  const filtered = q
    ? list.filter(
        (i) =>
          (i.value || '').toUpperCase().includes(q) ||
          (i.shortcut || '').toUpperCase().includes(q)
      )
    : list;
  return {
    success: true,
    offline: true,
    count: filtered.length,
    data: filtered,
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
    allergies: Array.isArray(payload.allergies) ? payload.allergies.map(upper).filter(Boolean) : [],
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
      payload,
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

  const updated = {
    ...existing,
    headName: payload.headName ? upper(payload.headName) : existing.headName,
    area: payload.area !== undefined ? upper(payload.area) : existing.area,
    houseNo: payload.houseNo !== undefined ? upper(payload.houseNo) : existing.houseNo,
    phone: payload.phone !== undefined ? String(payload.phone).trim() : existing.phone,
    registrationDoneBy: payload.registrationDoneBy || existing.registrationDoneBy,
  };

  if (idx !== -1) familiesCache[idx] = updated;
  else familiesCache.unshift(updated);
  await idbPutMany('families', [updated]);

  // Update head patient & family summaries on cached members
  for (const p of patientCache) {
    if (p.familyId === familyId) {
      updateCachedPatient({
        ...p,
        ...(p.isHead
          ? {
              name: updated.headName,
              area: updated.area,
              houseNo: updated.houseNo,
              phone: updated.phone,
              age: payload.age !== undefined ? upper(payload.age) : p.age,
              dob: payload.dob !== undefined ? payload.dob : p.dob,
              gender: payload.gender !== undefined ? payload.gender : p.gender,
              bloodGroup: payload.bloodGroup !== undefined ? upper(payload.bloodGroup) : p.bloodGroup,
            }
          : {}),
        family: {
          ...(p.family || {}),
          familyId,
          headName: updated.headName,
          area: updated.area,
          houseNo: updated.houseNo,
          phone: updated.phone,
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
    allergies: Array.isArray(payload.allergies) ? payload.allergies.map(upper).filter(Boolean) : [],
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
      payload,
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

  const updated = {
    ...existing,
    ...payload,
    name: payload.name ? upper(payload.name) : existing.name,
    age: payload.age !== undefined ? upper(payload.age) : existing.age,
    area: payload.area !== undefined ? upper(payload.area) : existing.area,
    houseNo: payload.houseNo !== undefined ? upper(payload.houseNo) : existing.houseNo,
  };
  updateCachedPatient(updated);

  await enqueueSyncOperation({
    opType: 'UPDATE_PATIENT',
    targetId: existing.patientId || id,
    payload,
  });

  return { success: true, offline: true, patient: updated };
};

export const offlineCreateVisit = async (payload) => {
  await ensureOfflineHydrated();
  let finalPatientId = payload.patientId;
  let finalFamilyId = payload.familyId;
  let clientPatientId = null;
  let clientFamilyId = null;

  // Mirror recordVisit's inline patient/family creation so relationships stay intact offline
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
      // Brand new family offline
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

  visitsCache.unshift(visit);
  await idbPutMany('visits', [visit]);

  const dues = await recalculateLocalDues(finalPatientId, finalFamilyId || '');
  if (patObj) {
    const recentVisits = visitsCache
      .filter((v) => v.patientId === finalPatientId)
      .slice(0, 3);
    updateCachedPatient({
      ...patObj,
      totalDue: dues.patientDue,
      deposit: dues.patientDeposit,
      recentVisits,
    });
  }

  await enqueueSyncOperation({
    opType: 'CREATE_VISIT',
    clientVisitId: tempVisitId,
    clientPatientId,
    clientFamilyId,
    payload: {
      ...payload,
      patientId: finalPatientId,
      familyId: finalFamilyId || '',
    },
  });

  return {
    success: true,
    offline: true,
    message: 'Visit saved offline. Will sync automatically when online.',
    visit,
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
  const numCharge = payload.charge !== undefined ? Math.max(0, Number(payload.charge) || 0) : existing.charge;
  const numReceived = payload.received !== undefined ? Math.max(0, Number(payload.received) || 0) : existing.received;
  const updated = {
    ...existing,
    ...payload,
    _id: existing._id,
    charge: numCharge,
    received: numReceived,
    due: Math.max(0, numCharge - numReceived),
    isEdited: true,
    editedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  visitsCache[idx] = updated;
  await idbPutMany('visits', [updated]);
  const dues = await recalculateLocalDues(updated.patientId, updated.familyId);

  await enqueueSyncOperation({
    opType: 'UPDATE_VISIT',
    targetId: String(existing._id),
    payload,
  });

  return {
    success: true,
    offline: true,
    visit: updated,
    ...dues,
  };
};

// --- Sync Execution & ID Remapping ---

let isSyncing = false;

const applyIdMapLocally = async (idMap) => {
  if (!idMap) return;
  const famMap = idMap.families || {};
  const patMap = idMap.patients || {};
  const visMap = idMap.visits || {};

  // Remap patientCache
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

  // Remap familiesCache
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

  // Remap visitsCache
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

  // Remap any remaining queued operations so future retries use real IDs
  for (const op of syncQueueCache) {
    if (op.targetId && famMap[op.targetId]) op.targetId = famMap[op.targetId].familyId;
    if (op.targetId && patMap[op.targetId]) op.targetId = patMap[op.targetId].patientId;
    if (op.targetId && visMap[op.targetId]) op.targetId = visMap[op.targetId]._id;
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
    for (const r of res.results || []) {
      if (r.status === 'synced' || r.status === 'already_synced') {
        syncedCount += 1;
        syncQueueCache = syncQueueCache.filter((q) => q.clientSyncId !== r.clientSyncId);
        await idbDelete('syncQueue', r.clientSyncId);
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
