import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from 'baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { broadcastDataChange } from '../utils/wsHub.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const AUTH_DIR = path.join(__dirname, '../../.baileys_auth');
const silentLogger = pino({ level: 'silent' });

let sock = null;
let status = 'disconnected'; // 'disconnected' | 'connecting' | 'qr' | 'connected'
let qrDataUrl = null;
let connectedPhone = '';
let connectedName = '';
let lastError = '';
let reconnectTimer = null;
let connectInFlight = null;
let manualDisconnect = false;

const emitStatus = () => {
  broadcastDataChange({
    entity: 'whatsapp',
    action: 'status',
    status,
  });
};

export const formatWhatsAppDigits = (rawPhone) => {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  digits = digits.replace(/^0+/, '');
  if (digits.length === 10) {
    digits = `91${digits}`;
  }
  return digits;
};

const clearAuthFiles = () => {
  try {
    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
  } catch (err) {
    console.warn('[WhatsApp] Could not clear auth dir:', err.message);
  }
};

const hasSavedCreds = () => {
  try {
    return fs.existsSync(path.join(AUTH_DIR, 'creds.json'));
  } catch {
    return false;
  }
};

const closeSocketOnly = () => {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (sock) {
    try {
      sock.ev.removeAllListeners('connection.update');
      sock.ev.removeAllListeners('creds.update');
      sock.end?.(undefined);
    } catch {
      // Ignore socket cleanup errors
    }
    sock = null;
  }
};

export const getWhatsAppStatus = () => ({
  status,
  qrDataUrl,
  connectedPhone,
  connectedName,
  lastError,
  hasSavedSession: hasSavedCreds(),
});

export const connectWhatsApp = async ({ forceFresh = false } = {}) => {
  if (connectInFlight) return connectInFlight;
  if (!forceFresh && status === 'connected' && sock) {
    return getWhatsAppStatus();
  }

  connectInFlight = (async () => {
    manualDisconnect = false;
    lastError = '';
    if (forceFresh) {
      closeSocketOnly();
      clearAuthFiles();
    } else {
      closeSocketOnly();
    }

    if (!fs.existsSync(AUTH_DIR)) {
      fs.mkdirSync(AUTH_DIR, { recursive: true });
    }

    status = 'connecting';
    qrDataUrl = null;
    emitStatus();

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

    let version;
    try {
      const latest = await Promise.race([
        fetchLatestBaileysVersion(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('version lookup timeout')), 3500)),
      ]);
      version = latest?.version;
    } catch {
      version = undefined;
    }

    const nextSock = makeWASocket({
      version,
      auth: state,
      logger: silentLogger,
      printQRInTerminal: false,
      browser: Browsers.windows('Medicure Clinic'),
      syncFullHistory: false,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      connectTimeoutMs: 25000,
    });

    sock = nextSock;

    nextSock.ev.on('creds.update', saveCreds);

    nextSock.ev.on('connection.update', async (update) => {
      if (sock !== nextSock) return;
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        try {
          qrDataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 2 });
          status = 'qr';
          lastError = '';
          emitStatus();
        } catch (err) {
          console.error('[WhatsApp] QR generation error:', err);
        }
      }

      if (connection === 'open') {
        qrDataUrl = null;
        status = 'connected';
        lastError = '';
        const rawId = String(nextSock.user?.id || '');
        connectedPhone = rawId.split(':')[0].split('@')[0] || '';
        connectedName = nextSock.user?.name || '';
        emitStatus();
        console.log(`[WhatsApp] Connected as +${connectedPhone || 'linked-device'}`);
      }

      if (connection === 'close') {
        const statusCode = lastDisconnect?.error?.output?.statusCode;
        const shouldClear =
          statusCode === DisconnectReason.loggedOut || statusCode === 401;

        qrDataUrl = null;
        sock = null;

        if (manualDisconnect || shouldClear) {
          if (shouldClear) {
            clearAuthFiles();
            lastError = 'WhatsApp session was logged out. Please scan the QR code again.';
          }
          status = 'disconnected';
          connectedPhone = '';
          connectedName = '';
          emitStatus();
          return;
        }

        // Handle post-QR 515 stream restart or transient socket drop cleanly
        status = 'connecting';
        lastError = statusCode === 515 ? '' : (lastDisconnect?.error?.message || '');
        emitStatus();

        if (!reconnectTimer && hasSavedCreds()) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connectWhatsApp().catch((err) => {
              console.error('[WhatsApp] Auto-reconnect failed:', err.message);
              status = 'disconnected';
              lastError = err.message;
              emitStatus();
            });
          }, 1500);
        } else if (!hasSavedCreds()) {
          status = 'disconnected';
          emitStatus();
        }
      }
    });

    return getWhatsAppStatus();
  })();

  try {
    return await connectInFlight;
  } finally {
    connectInFlight = null;
  }
};

export const initWhatsAppIfLinked = () => {
  if (hasSavedCreds()) {
    connectWhatsApp().catch((err) => {
      console.warn('[WhatsApp] Startup restore failed:', err.message);
    });
  }
};

export const logoutWhatsApp = async () => {
  manualDisconnect = true;
  if (sock) {
    try {
      await sock.logout();
    } catch {
      // Ignore logout failure when socket already closing
    }
  }
  closeSocketOnly();
  clearAuthFiles();
  status = 'disconnected';
  qrDataUrl = null;
  connectedPhone = '';
  connectedName = '';
  lastError = '';
  emitStatus();
  return getWhatsAppStatus();
};

const resolveRecipientJid = async (rawPhone) => {
  if (!sock || status !== 'connected') {
    const err = new Error(
      status === 'connecting'
        ? 'WhatsApp is still connecting — please wait a few seconds and try again.'
        : 'WhatsApp is not linked yet. Scan the QR code first.'
    );
    err.statusCode = 400;
    throw err;
  }

  const digits = formatWhatsAppDigits(rawPhone);
  if (digits.length < 10 || digits.length > 15) {
    const err = new Error('Please enter a valid 10-digit or international WhatsApp number.');
    err.statusCode = 400;
    throw err;
  }

  try {
    const results = await sock.onWhatsApp(digits);
    if (Array.isArray(results) && results.length > 0) {
      const match = results[0];
      if (match.exists === false) {
        const err = new Error(`+${digits} is not registered on WhatsApp.`);
        err.statusCode = 400;
        throw err;
      }
      if (match.jid) {
        return { jid: match.jid, digits };
      }
    }
  } catch (err) {
    if (err.statusCode === 400) throw err;
    // If onWhatsApp lookup hiccups transiently, still attempt standard JID
  }

  return { jid: `${digits}@s.whatsapp.net`, digits };
};

export const sendWhatsAppText = async (phone, message) => {
  const { jid, digits } = await resolveRecipientJid(phone);
  const text = String(message || '').trim();
  if (!text) {
    const err = new Error('Message text cannot be empty.');
    err.statusCode = 400;
    throw err;
  }
  await sock.sendMessage(jid, { text });
  return { jid, digits };
};

export const sendWhatsAppDocument = async (phone, buffer, fileName, caption = '') => {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error('PDF file payload is empty.');
    err.statusCode = 400;
    throw err;
  }
  const { jid, digits } = await resolveRecipientJid(phone);
  await sock.sendMessage(jid, {
    document: buffer,
    mimetype: 'application/pdf',
    fileName: fileName || 'Prescription.pdf',
    ...(caption ? { caption } : {}),
  });
  return { jid, digits };
};
