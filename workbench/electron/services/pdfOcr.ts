import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { pathToFileURL } from 'url';
import { app } from 'electron';
import { createCanvas } from '@napi-rs/canvas';
import { createWorker, type Worker } from 'tesseract.js';
import { getDataDir } from './paths.js';
import {
  extractPdfTextFromBuffer,
  extractPdfTextResultFromBuffer,
  type PdfExtractResult,
  type PdfPageText,
} from './pdfTextExtract.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const MIN_TEXT_CHARS = 40;
const DEFAULT_SCALE = 2;
const MAX_PAGES = 80;

export type PdfOcrProgress = {
  page: number;
  total: number;
  status: 'render' | 'recognize' | 'done';
};

let sharedWorker: Worker | null = null;
let workerInit: Promise<Worker> | null = null;

function resolveTesseractLangDir(): string {
  const candidates = [
    path.join(process.resourcesPath || '', 'tesseract'),
    path.join(app?.getAppPath?.() || '', 'resources', 'tesseract'),
    path.join(here, '../../resources/tesseract'),
    path.join(here, '../../node_modules/@tesseract.js-data/chi_sim/4.0.0_best_int'),
  ];
  for (const dir of candidates) {
    const gz = path.join(dir, 'chi_sim.traineddata.gz');
    const raw = path.join(dir, 'chi_sim.traineddata');
    if (fs.existsSync(gz) || fs.existsSync(raw)) return dir;
  }
  return candidates[candidates.length - 1];
}

async function getOcrWorker(): Promise<Worker> {
  if (sharedWorker) return sharedWorker;
  if (workerInit) return workerInit;

  workerInit = (async () => {
    const langPath = resolveTesseractLangDir();
    const cachePath = path.join(getDataDir(), 'tesseract-cache');
    fs.mkdirSync(cachePath, { recursive: true });
    const worker = await createWorker('chi_sim', 1, {
      langPath,
      gzip: true,
      cachePath,
      logger: () => {},
    });
    sharedWorker = worker;
    return worker;
  })();

  return workerInit;
}

export async function shutdownOcrWorker() {
  if (sharedWorker) {
    await sharedWorker.terminate();
    sharedWorker = null;
    workerInit = null;
  }
}

export async function pdfHasExtractableText(filePath: string): Promise<boolean> {
  const buf = fs.readFileSync(filePath);
  const text = await extractPdfTextFromBuffer(buf);
  return text.replace(/\s+/g, '').length >= MIN_TEXT_CHARS;
}

function configurePdfJsWorker(pdfjs: typeof import('pdfjs-dist/legacy/build/pdf.mjs')) {
  const workerCandidates = [
    path.join(here, '../../dist/pdf.worker.min.mjs'),
    path.join(here, '../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
  ];
  if (app?.isPackaged) {
    workerCandidates.unshift(
      path.join(process.resourcesPath, 'app.asar.unpacked', 'dist', 'pdf.worker.min.mjs'),
      path.join(app.getAppPath(), 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs'),
    );
  }
  let pdfWorkerHref = pathToFileURL(workerCandidates[workerCandidates.length - 1]).href;
  for (const c of workerCandidates) {
    if (fs.existsSync(c)) {
      pdfWorkerHref = pathToFileURL(c).href;
      break;
    }
  }
  pdfjs.GlobalWorkerOptions.workerSrc = pdfWorkerHref;
}

async function renderPagePng(page: import('pdfjs-dist/legacy/build/pdf.mjs').PDFPageProxy, scale: number) {
  const viewport = page.getViewport({ scale });
  const width = Math.max(1, Math.floor(viewport.width));
  const height = Math.max(1, Math.floor(viewport.height));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  await page.render({
    canvasContext: ctx as unknown as CanvasRenderingContext2D,
    viewport,
  }).promise;
  return canvas.toBuffer('image/png');
}

export async function ocrPdfFileWithPages(
  filePath: string,
  options?: {
    maxPages?: number;
    scale?: number;
    onProgress?: (p: PdfOcrProgress) => void;
  },
): Promise<PdfExtractResult> {
  const normalized = (filePath || '').trim();
  if (!normalized || !fs.existsSync(normalized)) return { text: '', pages: [] };

  const buf = fs.readFileSync(normalized);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  configurePdfJsWorker(pdfjs);

  const pdf = await pdfjs.getDocument({
    data: new Uint8Array(buf),
    useSystemFonts: true,
    isEvalSupported: false,
    disableFontFace: true,
  }).promise;

  const total = Math.min(pdf.numPages, options?.maxPages ?? MAX_PAGES);
  const scale = options?.scale ?? DEFAULT_SCALE;
  const ocrWorker = await getOcrWorker();
  const pages: PdfPageText[] = [];

  try {
    for (let pageNum = 1; pageNum <= total; pageNum++) {
      options?.onProgress?.({ page: pageNum, total, status: 'render' });
      const page = await pdf.getPage(pageNum);
      const png = await renderPagePng(page, scale);
      options?.onProgress?.({ page: pageNum, total, status: 'recognize' });
      const { data } = await ocrWorker.recognize(png);
      const text = (data.text || '').replace(/\s+/g, ' ').trim();
      if (text) pages.push({ page: pageNum, text });
    }
  } finally {
    await pdf.destroy();
  }

  options?.onProgress?.({ page: total, total, status: 'done' });
  return {
    text: pages.map((p) => p.text).join('\n\n'),
    pages,
  };
}

export async function ocrPdfFile(
  filePath: string,
  options?: {
    maxPages?: number;
    scale?: number;
    onProgress?: (p: PdfOcrProgress) => void;
  },
): Promise<string> {
  const result = await ocrPdfFileWithPages(filePath, options);
  return result.text;
}

export async function extractPdfTextWithOcr(
  filePath: string,
  onProgress?: (p: PdfOcrProgress) => void,
): Promise<PdfExtractResult> {
  if (await pdfHasExtractableText(filePath)) {
    return extractPdfTextResultFromBuffer(fs.readFileSync(filePath));
  }
  return ocrPdfFileWithPages(filePath, { onProgress });
}
