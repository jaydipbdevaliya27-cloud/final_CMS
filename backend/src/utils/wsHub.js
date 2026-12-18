import { WebSocketServer, WebSocket } from 'ws';

let wss = null;

/**
 * Initialize WebSocket hub on the existing HTTP server at /ws.
 */
export const initWebSocketHub = (server) => {
  if (wss) return wss;

  wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('error', () => {
      // Ignore client socket errors
    });
    try {
      ws.send(JSON.stringify({ type: 'cms:connected', timestamp: Date.now() }));
    } catch {
      // Ignore initial send errors
    }
  });

  // Heartbeat to keep connections alive across proxies
  const interval = setInterval(() => {
    if (!wss) return;
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) {
        return ws.terminate();
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        // Ignore ping errors
      }
    });
  }, 30000);

  wss.on('close', () => clearInterval(interval));
  return wss;
};

/**
 * Broadcast a CRUD data-change notification to all connected WebSocket clients.
 */
export const broadcastDataChange = (payload = {}) => {
  if (!wss) return;
  const message = JSON.stringify({
    type: 'cms:data-changed',
    timestamp: Date.now(),
    ...payload,
  });

  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(message);
      } catch {
        // Ignore individual send failures
      }
    }
  });
};
