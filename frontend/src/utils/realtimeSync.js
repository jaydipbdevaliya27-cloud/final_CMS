import { preloadPatients } from './patientCache.js';

let ws = null;
let reconnectTimer = null;
let heartbeatTimer = null;
let broadcastChan = null;
let backoffMs = 1500;
let shouldRun = false;
let lastLocalMutationTs = 0;
let lastSeenSeq = null;

const ENTITY_EVENTS = {
  family: ['cms_family_updated', 'cms_visit_saved'],
  patient: ['cms_patient_updated', 'cms_visit_saved'],
  visit: ['cms_visit_saved'],
  cut: ['cms_cut_updated'],
  expense: ['cms_expense_updated'],
  masterData: ['cms_master_updated'],
  certificate: ['cms_certificate_updated'],
  labReport: ['cms_visit_saved'],
  doctor: ['cms_doctor_updated'],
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
    // Notify other tabs in the same browser immediately (even offline)
    try {
      broadcastChan?.postMessage({ type: 'cms:data-changed', entity, action, detail });
    } catch {
      // Ignore BroadcastChannel errors
    }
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
const scheduleCacheRefresh = (entity) => {
  if (entity === 'masterData' && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('cms_master_cache_invalidate'));
  }
  if (['family', 'patient', 'visit', 'sync', 'labReport'].includes(entity)) {
    clearTimeout(refreshDebounceTimer);
    refreshDebounceTimer = setTimeout(() => {
      preloadPatients(true).catch(() => { });
    }, 150);
  }
};

const handleRemoteMessage = (payload) => {
  if (!payload) return;

  if (payload.type === 'cms:connected') {
    const serverSeq = typeof payload.seq === 'number' ? payload.seq : 0;
    if (lastSeenSeq !== null && serverSeq > lastSeenSeq) {
      // Missed updates while disconnected/asleep -> refresh all views cleanly
      scheduleCacheRefresh('sync');
      emitRealtimeDataChange('sync', 'sync', { missedUpdates: true }, true);
    }
    lastSeenSeq = serverSeq;
    return;
  }

  if (payload.type === 'pong') {
    if (typeof payload.seq === 'number' && lastSeenSeq !== null && payload.seq > lastSeenSeq) {
      lastSeenSeq = payload.seq;
      scheduleCacheRefresh('sync');
      emitRealtimeDataChange('sync', 'sync', { missedUpdates: true }, true);
    }
    return;
  }

  if (payload.type !== 'cms:data-changed') return;
  if (typeof payload.seq === 'number') {
    lastSeenSeq = payload.seq;
  }

  const { entity, action } = payload;
  const isOwnEcho = Date.now() - lastLocalMutationTs < 600;
  if (!isOwnEcho) {
    scheduleCacheRefresh(entity);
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
      clearInterval(heartbeatTimer);
      heartbeatTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'ping' }));
          } catch {
            // Ignore send error
          }
        }
      }, 20000);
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
      clearInterval(heartbeatTimer);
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

  if (typeof BroadcastChannel !== 'undefined' && !broadcastChan) {
    try {
      broadcastChan = new BroadcastChannel('cms_realtime_channel');
      broadcastChan.onmessage = (event) => {
        const msg = event?.data;
        if (msg?.type === 'cms:data-changed') {
          scheduleCacheRefresh(msg.entity);
          emitRealtimeDataChange(msg.entity, msg.action, msg.detail || {}, true);
        }
      };
    } catch {
      broadcastChan = null;
    }
  }

  connectSocket();

  const onOnline = () => {
    backoffMs = 1500;
    connectSocket();
  };

  const onVisibilityOrFocus = () => {
    if (document.visibilityState === 'visible') {
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        connectSocket();
      } else {
        try {
          ws.send(JSON.stringify({ type: 'ping' }));
        } catch {
          connectSocket();
        }
      }
    }
  };

  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisibilityOrFocus);
  window.addEventListener('focus', onVisibilityOrFocus);

  return () => {
    shouldRun = false;
    clearTimeout(reconnectTimer);
    clearTimeout(refreshDebounceTimer);
    clearInterval(heartbeatTimer);
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    window.removeEventListener('focus', onVisibilityOrFocus);
    if (broadcastChan) {
      try {
        broadcastChan.close();
      } catch {
        // Ignore
      }
      broadcastChan = null;
    }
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
