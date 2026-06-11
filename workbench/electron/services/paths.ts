import path from 'path';
import { fileURLToPath } from 'url';
import { app } from 'electron';
import fs from 'fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** 便携版：数据目录与 exe 同盘 */
export function getAppRoot(): string {
  if (process.env.PORTABLE_EXECUTABLE_DIR) {
    return process.env.PORTABLE_EXECUTABLE_DIR;
  }
  if (app.isPackaged) {
    return path.dirname(process.execPath);
  }
  return path.resolve(__dirname, '../..');
}

export function getDataDir(): string {
  const dir = path.join(getAppRoot(), 'data');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'elasticsearch'), { recursive: true });
  return dir;
}

export function getDbPath(): string {
  return path.join(getDataDir(), 'workbench.db');
}

export function getFilesDir(): string {
  return path.join(getDataDir(), 'files');
}

export function getEsDataDir(): string {
  return path.join(getDataDir(), 'elasticsearch');
}

/** 便携 ES 安装目录（用户可将 ES 解压到 resources/elasticsearch） */
export function getBundledEsDir(): string {
  return path.join(getAppRoot(), 'resources', 'elasticsearch');
}
