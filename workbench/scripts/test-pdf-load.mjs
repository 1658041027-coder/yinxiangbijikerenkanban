import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const workerPath = path.resolve(__dirname, '../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs');
GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;

const pdfArg = process.argv[2];
if (!pdfArg) {
  console.error('Usage: node scripts/test-pdf-load.mjs <pdf-path>');
  process.exit(1);
}

const data = new Uint8Array(fs.readFileSync(pdfArg));
console.log('bytes', data.length);

const t0 = Date.now();
const task = getDocument({ data, useSystemFonts: true, isEvalSupported: false });
const doc = await Promise.race([
  task.promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error('timeout 30s')), 30000)),
]);
console.log('pages', doc.numPages, 'ms', Date.now() - t0);
const page = await doc.getPage(1);
const vp = page.getViewport({ scale: 1.2 });
console.log('page1', Math.round(vp.width), 'x', Math.round(vp.height));
doc.destroy();
console.log('ok');
