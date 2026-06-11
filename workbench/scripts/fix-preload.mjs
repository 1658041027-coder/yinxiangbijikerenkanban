import fs from 'fs';
import path from 'path';

const dir = path.join('dist-electron-new', 'preload');
const jsPath = path.join(dir, 'index.js');
const cjsPath = path.join(dir, 'index.cjs');

if (!fs.existsSync(jsPath)) {
  console.error('[fix-preload] missing', jsPath);
  process.exit(1);
}

if (fs.existsSync(cjsPath)) fs.unlinkSync(cjsPath);
fs.renameSync(jsPath, cjsPath);
console.log('[fix-preload] wrote', cjsPath);
