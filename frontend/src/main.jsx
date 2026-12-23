import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import { masterDataCache } from './components/common/MasterDataInput';
import { patientCache } from './utils/patientCache';

// Ensure in-memory caches are globally accessible on window from initial load
if (typeof window !== 'undefined') {
  window.masterDataCache = masterDataCache;
  window.patientCache = patientCache;
  window.__CMS_MOUNTED__ = true;
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>
);

// Register PWA Service Worker for Offline Caching & App Installation
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const sendLoadedAssetsToSw = (sw) => {
      if (!sw) return;
      try {
        const origin = window.location.origin;
        const resourceUrls = performance
          .getEntriesByType('resource')
          .map((entry) => entry.name)
          .filter((name) => name.startsWith(origin) && !name.includes('/api/'));
        sw.postMessage({ type: 'WARM_CACHE', urls: resourceUrls });
      } catch {
        sw.postMessage({ type: 'WARM_CACHE', urls: [] });
      }
    };

    const hadController = Boolean(navigator.serviceWorker.controller);
    let hasReloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      sendLoadedAssetsToSw(navigator.serviceWorker.controller);
      if (hadController && !hasReloaded && navigator.onLine !== false) {
        hasReloaded = true;
        window.location.reload();
      }
    });

    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        console.log('[PWA] Service Worker registered with scope:', reg.scope);
        reg.update().catch(() => { });
        window.addEventListener('online', () => {
          reg.update().catch(() => { });
        });
        if (reg.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        reg.addEventListener('updatefound', () => {
          const nextWorker = reg.installing;
          if (!nextWorker) return;
          nextWorker.addEventListener('statechange', () => {
            if (nextWorker.state === 'installed' && reg.waiting) {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
          });
        });

        setTimeout(() => {
          sendLoadedAssetsToSw(navigator.serviceWorker.controller || reg.active);
        }, 1200);
      })
      .catch((err) => {
        console.warn('[PWA] Service Worker registration failed:', err);
      });
  });
}
