import { useEffect, useRef } from 'react';

/**
 * Subscribe to live CRUD updates (both local offline/online mutations and remote WebSocket broadcasts).
 */
export const useRealtimeRefresh = (entities, onRefresh) => {
  const callbackRef = useRef(onRefresh);
  callbackRef.current = onRefresh;
  const key = Array.isArray(entities) ? entities.join('|') : String(entities || '*');

  useEffect(() => {
    const allowed = new Set(key === '*' ? ['*'] : key.split('|').filter(Boolean));
    const handler = (e) => {
      const detail = e?.detail || {};
      const entity = detail.entity;
      if (!entity || allowed.has('*') || allowed.has(entity) || entity === 'sync') {
        callbackRef.current?.(detail);
      }
    };
    window.addEventListener('cms_realtime_update', handler);
    return () => window.removeEventListener('cms_realtime_update', handler);
  }, [key]);
};
