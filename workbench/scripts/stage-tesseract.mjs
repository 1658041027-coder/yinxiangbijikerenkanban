import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(
  root,
  'node_modules/@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz',
);
const destDir = path.join(root, 'resources/tesseract');
const dest = path.join(destDir, 'chi_sim.traineddata.gz');

if (!fs.existsSync(src)) {
  console.error('[stage-tesseract] missing:', src);
  process.exit(1);
}
fs.mkdirSync(destDir, { recursive: true });
fs.copyFileSync(src, dest);
console.log('[stage-tesseract] copied chi_sim to resources/tesseract/');
