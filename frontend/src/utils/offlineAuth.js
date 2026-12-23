const OFFLINE_AUTH_KEY = 'cms_offline_auth_v1';
const OFFLINE_SESSION_KEY = 'cms_offline_session_v1';

const toHex = (bytes) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

const generateSalt = (byteLength = 16) => {
  const arr = new Uint8Array(byteLength);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < byteLength; i++) {
      arr[i] = Math.floor(Math.random() * 256);
    }
  }
  return toHex(arr);
};

// Constant-time string comparison to avoid timing leaks
const safeEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
};

// Pure-JS SHA-256 fallback when crypto.subtle is unavailable (e.g. non-localhost HTTP)
const sha256Fallback = (ascii) => {
  const rightRotate = (val, amount) => (val >>> amount) | (val << (32 - amount));
  const mathPow = Math.pow;
  const maxWord = mathPow(2, 32);
  let result = '';
  const words = [];
  const asciiBitLength = ascii.length * 8;
  const hash = (sha256Fallback.h = sha256Fallback.h || []);
  const k = (sha256Fallback.k = sha256Fallback.k || []);
  let primeCounter = k.length;
  const isComposite = {};
  for (let candidate = 2; primeCounter < 64; candidate++) {
    if (!isComposite[candidate]) {
      for (let i = 0; i < 313; i += candidate) isComposite[i] = candidate;
      hash[primeCounter] = (mathPow(candidate, 0.5) * maxWord) | 0;
      k[primeCounter++] = (mathPow(candidate, 1 / 3) * maxWord) | 0;
    }
  }
  ascii += '\x80';
  while ((ascii.length % 64) - 56) ascii += '\x00';
  for (let i = 0; i < ascii.length; i++) {
    const j = ascii.charCodeAt(i);
    words[i >> 2] |= j << (((3 - i) % 4) * 8);
  }
  words[words.length] = (asciiBitLength / maxWord) | 0;
  words[words.length] = asciiBitLength;

  const h = hash.slice(0);
  for (let j = 0; j < words.length; ) {
    const w = words.slice(j, (j += 16));
    const oldHash = h.slice(0);
    for (let i = 0; i < 64; i++) {
      const w15 = w[i - 15];
      const w2 = w[i - 2];
      const a = h[0];
      const e = h[4];
      const temp1 =
        h[7] +
        (rightRotate(e, 6) ^ rightRotate(e, 11) ^ rightRotate(e, 25)) +
        ((e & h[5]) ^ (~e & h[6])) +
        k[i] +
        (w[i] =
          i < 16
            ? w[i]
            : (w[i - 16] +
                (rightRotate(w15, 7) ^ rightRotate(w15, 18) ^ (w15 >>> 3)) +
                w[i - 7] +
                (rightRotate(w2, 17) ^ rightRotate(w2, 19) ^ (w2 >>> 10))) |
              0);
      const temp2 =
        (rightRotate(a, 2) ^ rightRotate(a, 13) ^ rightRotate(a, 22)) +
        ((a & h[1]) ^ (a & h[2]) ^ (h[1] & h[2]));
      h.unshift((temp1 + temp2) | 0);
      h[4] = (h[4] + temp1) | 0;
      h.pop();
    }
    for (let i = 0; i < 8; i++) h[i] = (h[i] + oldHash[i]) | 0;
  }
  for (let i = 0; i < 8; i++) {
    for (let j = 3; j + 1; j--) {
      const b = (h[i] >> (j * 8)) & 255;
      result += (b < 16 ? '0' : '') + b.toString(16);
    }
  }
  return result;
};

const deriveSaltedHash = async (secret, salt, preferredAlgo = null) => {
  const canUseSubtle =
    typeof window !== 'undefined' &&
    window.crypto?.subtle &&
    typeof TextEncoder !== 'undefined';
  const algo = preferredAlgo || (canUseSubtle ? 'pbkdf2-v1' : 'sha256-iter-v1');

  if (algo === 'pbkdf2-v1' && canUseSubtle) {
    const enc = new TextEncoder();
    const keyMaterial = await window.crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );
    const derivedBits = await window.crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: enc.encode(salt),
        iterations: 100000,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );
    return { algo, hash: toHex(new Uint8Array(derivedBits)) };
  }

  // Iterative salted SHA-256 fallback
  let digest = `${salt}:${secret}`;
  for (let i = 0; i < 1000; i++) {
    digest = sha256Fallback(`${salt}:${digest}`);
  }
  return { algo: 'sha256-iter-v1', hash: digest };
};

const readStoredAuth = () => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(OFFLINE_AUTH_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const isNetworkOrOfflineError = (err) => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (!err) return false;
  if (err.offline || err.code === 'ERR_NETWORK' || err.code === 'ECONNABORTED') return true;
  if (err.response?.status === 503 && err.response?.data?.offline) return true;
  if (!err.response && err.request) return true;
  return false;
};

export const setOfflineSessionActive = (active) => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    if (active) {
      window.localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify({ active: true, ts: Date.now() }));
    } else {
      window.localStorage.removeItem(OFFLINE_SESSION_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
};

export const saveOfflineCredentials = async (username, password, doctorProfile) => {
  if (!username || !password || !doctorProfile) return false;
  try {
    const cleanUser = String(username).trim().toLowerCase();
    const salt = generateSalt(16);
    const [userRes, passRes] = await Promise.all([
      deriveSaltedHash(cleanUser, salt),
      deriveSaltedHash(String(password), salt),
    ]);

    const record = {
      algo: passRes.algo,
      salt,
      usernameHash: userRes.hash,
      passwordHash: passRes.hash,
      doctor: doctorProfile,
      updatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(OFFLINE_AUTH_KEY, JSON.stringify(record));
    setOfflineSessionActive(true);
    return true;
  } catch (err) {
    console.warn('Could not persist offline credentials:', err);
    return false;
  }
};

export const updateOfflineDoctorProfile = (doctorProfile) => {
  if (!doctorProfile) return;
  try {
    const existing = readStoredAuth();
    if (!existing) return;
    existing.doctor = doctorProfile;
    existing.updatedAt = new Date().toISOString();
    window.localStorage.setItem(OFFLINE_AUTH_KEY, JSON.stringify(existing));
  } catch {
    // Ignore
  }
};

export const verifyOfflineCredentials = async (username, password) => {
  const stored = readStoredAuth();
  if (!stored || !stored.salt || !stored.usernameHash || !stored.passwordHash || !stored.doctor) {
    return null;
  }

  const cleanUser = String(username || '').trim().toLowerCase();
  if (!cleanUser || !password) return null;

  const [userRes, passRes] = await Promise.all([
    deriveSaltedHash(cleanUser, stored.salt, stored.algo),
    deriveSaltedHash(String(password), stored.salt, stored.algo),
  ]);

  if (safeEqual(userRes.hash, stored.usernameHash) && safeEqual(passRes.hash, stored.passwordHash)) {
    setOfflineSessionActive(true);
    return stored.doctor;
  }
  return null;
};

export const verifyOfflinePasswordOnly = async (password) => {
  const stored = readStoredAuth();
  if (!stored || !stored.salt || !stored.passwordHash || !stored.doctor) {
    return null;
  }
  if (!password) return null;
  const passRes = await deriveSaltedHash(String(password), stored.salt, stored.algo);
  return safeEqual(passRes.hash, stored.passwordHash) ? stored.doctor : null;
};

export const getCachedOfflineSession = () => {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const sessionRaw = window.localStorage.getItem(OFFLINE_SESSION_KEY);
    if (!sessionRaw) return null;
    const session = JSON.parse(sessionRaw);
    if (!session?.active) return null;
    const stored = readStoredAuth();
    return stored?.doctor || null;
  } catch {
    return null;
  }
};

export const hasOfflineCredentials = () => Boolean(readStoredAuth()?.doctor);
