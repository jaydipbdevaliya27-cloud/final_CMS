import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const backendDir = path.join(rootDir, 'backend');
const frontendDir = path.join(rootDir, 'frontend');
const logsDir = path.join(rootDir, 'logs');
const pwaTargetPath = path.join(__dirname, 'pwa-target.json');

const BACKEND_HEALTH_URL = 'http://127.0.0.1:5001/api/health';
const FRONTEND_URL = 'http://localhost:5173';
const APP_OPEN_URL = 'http://localhost:5173';
const noOpen = process.argv.includes('--no-open');

const checkUrl = (url, timeoutMs = 1500) =>
  new Promise((resolve) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });

const ensureDir = (dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
};

const spawnDetachedServer = (command, args, cwd, logFileName, useShell = false) => {
  ensureDir(logsDir);
  const logFd = fs.openSync(path.join(logsDir, logFileName), 'a');
  const state = { exited: false };
  const child = spawn(command, args, {
    cwd,
    detached: true,
    windowsHide: true,
    shell: useShell,
    stdio: ['ignore', logFd, logFd],
  });
  try {
    fs.closeSync(logFd);
  } catch {
    // Ignore close error
  }
  child.on('exit', () => {
    state.exited = true;
  });
  child.unref();
  return state;
};

const waitUntilReady = async (url, maxWaitMs = 25000, childState = null) => {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    if (await checkUrl(url)) return true;
    if (childState?.exited) return false;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
};

const splitWindowsArgs = (argString) => {
  const matches = String(argString || '').match(/"[^"]+"|\S+/g) || [];
  return matches.map((token) =>
    token.startsWith('"') && token.endsWith('"') ? token.slice(1, -1) : token
  );
};

const launchInstalledPwa = () => {
  try {
    if (!fs.existsSync(pwaTargetPath)) return false;
    const raw = fs.readFileSync(pwaTargetPath, 'utf8');
    const saved = JSON.parse(raw);
    const proxyExe = String(saved?.proxyExe || '').trim();
    const argsList = splitWindowsArgs(saved?.arguments || '');
    if (proxyExe && fs.existsSync(proxyExe) && argsList.length > 0) {
      const child = spawn(proxyExe, argsList, {
        detached: true,
        windowsHide: false,
        stdio: 'ignore',
      });
      child.unref();
      return true;
    }
  } catch (err) {
    console.warn('[Launcher] Could not launch saved PWA proxy shortcut:', err.message);
  }
  return false;
};

const openPwaWindow = (url) => {
  if (process.platform === 'win32') {
    if (launchInstalledPwa()) return;

    const browserCandidates = [
      `${process.env['ProgramFiles'] || 'C:\\Program Files'}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env.LOCALAPPDATA || ''}\\Google\\Chrome\\Application\\chrome.exe`,
      `${process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'}\\Microsoft\\Edge\\Application\\msedge.exe`,
      `${process.env['ProgramFiles'] || 'C:\\Program Files'}\\Microsoft\\Edge\\Application\\msedge.exe`,
    ];

    const browserExe = browserCandidates.find((p) => p && fs.existsSync(p));
    if (browserExe) {
      const child = spawn(browserExe, [`--app=${url}`], {
        detached: true,
        windowsHide: false,
        stdio: 'ignore',
      });
      child.unref();
      return;
    }

    const fallback = spawn('cmd', ['/c', 'start', '', url], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    fallback.unref();
    return;
  }

  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(opener, [url], { detached: true, stdio: 'ignore' });
  child.unref();
};

async function main() {
  const [backendUp, frontendUp] = await Promise.all([
    checkUrl(BACKEND_HEALTH_URL),
    checkUrl(FRONTEND_URL),
  ]);

  let backendState = null;
  if (!backendUp) {
    console.log('[Launcher] Starting backend server on port 5001...');
    backendState = spawnDetachedServer(process.execPath, ['src/server.js'], backendDir, 'backend.log', false);
  } else {
    console.log('[Launcher] Backend already running on port 5001.');
  }

  let frontendState = null;
  if (!frontendUp) {
    const distIndex = path.join(frontendDir, 'dist', 'index.html');
    if (!fs.existsSync(distIndex)) {
      console.log('[Launcher] Building frontend bundle for reliable offline PWA caching...');
      spawnSync('npm', ['run', 'build'], {
        cwd: frontendDir,
        shell: process.platform === 'win32',
        windowsHide: true,
        stdio: 'ignore',
      });
    }
    const viteBin = path.join(frontendDir, 'node_modules', 'vite', 'bin', 'vite.js');
    console.log('[Launcher] Starting frontend preview server on port 5173...');
    if (fs.existsSync(viteBin)) {
      frontendState = spawnDetachedServer(
        process.execPath,
        [viteBin, 'preview', '--port', '5173', '--strictPort', '--host'],
        frontendDir,
        'frontend.log',
        false
      );
    } else {
      frontendState = spawnDetachedServer(
        'npm',
        ['run', 'preview', '--', '--port', '5173', '--strictPort', '--host'],
        frontendDir,
        'frontend.log',
        process.platform === 'win32'
      );
    }
  } else {
    console.log('[Launcher] Frontend already running on port 5173.');
  }

  const [fReady, bReady] = await Promise.all([
    frontendUp ? true : waitUntilReady(FRONTEND_URL, 25000, frontendState),
    backendUp ? true : waitUntilReady(BACKEND_HEALTH_URL, 7000, backendState),
  ]);

  if (!bReady) {
    console.warn('[Launcher] Backend did not respond yet (offline or check logs/backend.log).');
  }
  if (!fReady) {
    console.warn('[Launcher] Frontend did not respond within timeout (check logs/frontend.log).');
  }

  if (!noOpen) {
    openPwaWindow(APP_OPEN_URL);
  }
}

main().catch((err) => {
  console.error('[Launcher] Error:', err);
  process.exit(1);
});
