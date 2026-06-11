import { type ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { getAppRoot } from './paths.js';

export const EPUB_SERVICE_PORT = 8765;
export const EPUB_SERVICE_BASE = `http://127.0.0.1:${EPUB_SERVICE_PORT}`;

let epubProc: ChildProcess | null = null;

function getPackagedEpubExe() {
  return path.join(process.resourcesPath, 'EPUBService', 'EPUBService.exe');
}

function getDevPythonServiceDir() {
  return path.join(getAppRoot(), 'python-service');
}

async function waitForHealth(retries = 40): Promise<boolean> {
  for (let i = 0; i < retries; i += 1) {
    try {
      const res = await fetch(`${EPUB_SERVICE_BASE}/api/epub/health`);
      if (res.ok) return true;
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function spawnPackagedService() {
  const exe = getPackagedEpubExe();
  if (!fs.existsSync(exe)) {
    console.error('[epub-service] missing', exe);
    return null;
  }
  return spawn(exe, [], {
    cwd: path.dirname(exe),
    stdio: 'ignore',
    windowsHide: true,
    detached: false,
  });
}

function spawnDevService() {
  const cwd = getDevPythonServiceDir();
  const candidates = ['python', 'py', 'python3'];
  for (const bin of candidates) {
    try {
      const proc = spawn(
        bin,
        ['-m', 'uvicorn', 'main:app', '--host', '127.0.0.1', '--port', String(EPUB_SERVICE_PORT)],
        { cwd, stdio: 'ignore', windowsHide: true, detached: false },
      );
      proc.on('error', () => undefined);
      return proc;
    } catch {
      /* try next */
    }
  }
  return null;
}

export async function startEpubPythonService(): Promise<boolean> {
  if (epubProc) return waitForHealth(5);

  try {
    const ok = await waitForHealth(3);
    if (ok) return true;
  } catch {
    /* not running */
  }

  epubProc = app.isPackaged ? spawnPackagedService() : spawnDevService();
  if (!epubProc) return false;

  epubProc.on('exit', () => {
    if (epubProc) epubProc = null;
  });

  const ready = await waitForHealth();
  if (!ready) {
    stopEpubPythonService();
  }
  return ready;
}

export function stopEpubPythonService() {
  if (!epubProc) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(epubProc.pid), '/f', '/t'], { stdio: 'ignore', windowsHide: true });
    } else {
      epubProc.kill('SIGTERM');
    }
  } catch {
    /* ignore */
  }
  epubProc = null;
}
