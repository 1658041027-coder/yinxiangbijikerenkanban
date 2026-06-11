import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { app, BrowserWindow, shell } from 'electron';
import { registerKnowledgeFileProtocol, registerKnowledgeFileScheme } from '../services/knowledgeFileProtocol.js';
import { registerIpcHandlers } from '../ipc.js';
import { initSearch, shutdownSearch } from '../services/search.js';
import { getDataDir } from '../services/paths.js';
import { ensureDbInit, flushDbSync } from '../services/database.js';
import { installApplicationMenu } from './menu.js';
import { stopEpubPythonService } from '../services/epubPythonService.js';
import { shutdownOcrWorker } from '../services/pdfOcr.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** 便携版：localStorage 与业务数据同目录，避免配置丢失 */
function configurePortableUserData() {
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  const root = portableDir || (app.isPackaged ? path.dirname(process.execPath) : '');
  if (!root) return;
  const profileDir = path.join(root, 'data', 'profile');
  fs.mkdirSync(profileDir, { recursive: true });
  app.setPath('userData', profileDir);
}

configurePortableUserData();
registerKnowledgeFileScheme();

function resolvePreloadPath() {
  const candidates = [
    path.join(__dirname, '../preload/index.cjs'),
    path.join(app.getAppPath(), 'dist-electron-new', 'preload', 'index.cjs'),
    path.join(__dirname, '../preload/index.js'),
    path.join(app.getAppPath(), 'dist-electron-new', 'preload', 'index.js'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0];
}

let mainWindow: BrowserWindow | null = null;

const isDev = process.env.VITE_DEV === '1' || !app.isPackaged;

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: '个人工作台',
    backgroundColor: '#f5f6f8',
    autoHideMenuBar: false,
    webPreferences: {
      preload: resolvePreloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  installApplicationMenu(mainWindow);

  if (isDev) {
    await mainWindow.loadURL('http://localhost:5173');
  } else {
    await mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow?.webContents.focus();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

app.whenReady().then(async () => {
  getDataDir();
  registerKnowledgeFileProtocol();
  registerIpcHandlers();
  await ensureDbInit();
  const { getFtsDocumentCount, rebuildFtsIndex } = await import('../services/ftsIndex.js');
  if (getFtsDocumentCount() === 0) {
    void rebuildFtsIndex()
      .then((n) => console.log('[FTS] initial index built:', n))
      .catch((e) => console.error('[FTS] initial index failed', e));
  }
  await createWindow();
  void initSearch().then((s) => console.log('[ES]', s.message)).catch((e) => console.error('[ES]', e));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  flushDbSync();
  shutdownSearch();
  stopEpubPythonService();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  flushDbSync();
  stopEpubPythonService();
  void shutdownOcrWorker();
});
