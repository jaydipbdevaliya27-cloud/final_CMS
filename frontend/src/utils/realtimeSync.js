import { preloadPatients } from './patientCache.js';

let ws = null;
let reconnectTimer = null;
let backoffMs = 1500;
let shouldRun = false;
let lastLocalMutationTs = 0;

const ENTITY_EVENTS = {
  family: ['cms_family_updated', 'cms_visit_saved'],
  patient: ['cms_patient_updated', 'cms_visit_saved'],
  visit: ['cms_visit_saved'],
  cut: ['cms_cut_updated'],
  expense: ['cms_expense_updated'],
  masterData: ['cms_master_updated'],
  sync: ['cms_visit_saved', 'cms_family_updated', 'cms_patient_updated', 'cms_cut_updated', 'cms_expense_updated'],
};

const buildWsUrl = () => {
  if (typeof window === 'undefined') return '';
  const apiUrl = import.meta.env?.VITE_API_URL || '';
  if (apiUrl.startsWith('http://') || apiUrl.startsWith('https://')) {
    const parsed = new URL(apiUrl);
    const proto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${parsed.host}/ws`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
};

/**
 * Emit live UI refresh events after any local (online or offline) or remote CRUD change.
 */
export const emitRealtimeDataChange = (entity, action = 'update', detail = {}, fromRemote = false) => {
  if (typeof window === 'undefined') return;
  if (!fromRemote) {
    lastLocalMutationTs = Date.now();
  }

  const eventNames = new Set(ENTITY_EVENTS[entity] || []);
  if (action === 'delete' && (entity === 'family' || entity === 'patient')) {
    eventNames.add('cms_patient_deleted');
  }

  try {
    window.dispatchEvent(
      new CustomEvent('cms_realtime_update', { detail: { entity, action, fromRemote, ...detail } })
    );
    for (const evName of eventNames) {
      window.dispatchEvent(new CustomEvent(evName, { detail: { entity, action, fromRemote, ...detail } }));
    }
  } catch {
    // Ignore event dispatch failures
  }
};

let refreshDebounceTimer = null;
const handleRemoteMessage = (payload) => {
  if (!payload || payload.type !== 'cms:data-changed') return;
  const { entity, action } = payload;

  // If this tab just performed a mutation within the last 600ms, its own API wrapper already
  // updated local caches & emitted events; still notify other views cleanly without double-preloading.
  const isOwnEcho = Date.now() - lastLocalMutationTs < 600;

  if (entity === 'masterData' && !isOwnEcho && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('cms_master_cache_invalidate'));
  }

  if (!isOwnEcho && ['family', 'patient', 'visit', 'sync'].includes(entity)) {
    clearTimeout(refreshDebounceTimer);
    refreshDebounceTimer = setTimeout(() => {
      preloadPatients(true).catch(() => { });
    }, 150);
  }

  if (!isOwnEcho) {
    emitRealtimeDataChange(entity, action, payload, true);
  }
};

const connectSocket = () => {
  if (!shouldRun || typeof window === 'undefined' || typeof WebSocket === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  const url = buildWsUrl();
  if (!url) return;

  try {
    ws = new WebSocket(url);
    ws.onopen = () => {
      backoffMs = 1500;
    };
    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(event.data);
        handleRemoteMessage(parsed);
      } catch {
        // Ignore malformed frames
      }
    };
    ws.onclose = () => {
      ws = null;
      if (shouldRun && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(connectSocket, backoffMs);
        backoffMs = Math.min(backoffMs * 1.5, 15000);
      }
    };
    ws.onerror = () => {
      // Let onclose schedule reconnect
    };
  } catch {
    // Ignore constructor failure
  }
};

export const startRealtimeWebSocket = () => {
  if (typeof window === 'undefined') return () => { };
  shouldRun = true;
  connectSocket();

  const onOnline = () => {
    backoffMs = 1500;
    connectSocket();
  };
  window.addEventListener('online', onOnline);

  return () => {
    shouldRun = false;
    clearTimeout(reconnectTimer);
    clearTimeout(refreshDebounceTimer);
    window.removeEventListener('online', onOnline);
    if (ws) {
      try {
        ws.close();
      } catch {
        // Ignore
      }
      ws = null;
    }
  };
};
