import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import { fileURLToPath } from 'url';
import { app } from 'electron';

const here = path.dirname(fileURLToPath(import.meta.url));

let workerConfigured = false;

export type PdfPageText = { page: number; text: string };

export type PdfExtractResult = {
  text: string;
  pages: PdfPageText[];
};

function resolvePdfWorkerSrc(): string {
  const candidates = [
    path.join(here, '../../dist/pdf.worker.min.mjs'),
    path.join(here, '../../public/pdf.worker.min.mjs'),
    path.join(here, '../../node_modules/pdfjs-dist/build/pdf.worker.min.mjs'),
  ];
  if (app?.isPackaged) {
    candidates.unshift(
      path.join(process.resourcesPath, 'app.asar.unpacked', 'dist', 'pdf.worker.min.mjs'),
      path.join(app.getAppPath(), 'dist', 'pdf.worker.min.mjs'),
      path.join(app.getAppPath(), 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs'),
    );
  }
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return pathToFileURL(candidate).href;
  }
  return pathToFileURL(candidates[candidates.length - 1]).href;
}

async function ensurePdfJsWorker(pdfjs: typeof import('pdfjs-dist/legacy/build/pdf.mjs')) {
  if (workerConfigured) return;
  pdfjs.GlobalWorkerOptions.workerSrc = resolvePdfWorkerSrc();
  workerConfigured = true;
}

export async function extractPdfTextResultFromBuffer(buf: Buffer): Promise<PdfExtractResult> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  await ensurePdfJsWorker(pdfjs);

  const task = pdfjs.getDocument({
    data: new Uint8Array(buf),
    useSystemFonts: true,
    isEvalSupported: false,
    disableFontFace: true,
  });

  const pdf = await task.promise;
  const pages: PdfPageText[] = [];
  try {
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((item) => ('str' in item ? String(item.str) : ''))
        .join('');
      if (pageText.trim()) pages.push({ page: pageNum, text: pageText });
    }
  } finally {
    await pdf.destroy();
  }

  return {
    text: pages.map((p) => p.text).join('\n'),
    pages,
  };
}

export async function extractPdfTextFromBuffer(buf: Buffer): Promise<string> {
  const result = await extractPdfTextResultFromBuffer(buf);
  return result.text;
}

export async function extractPdfText(filePath: string): Promise<string> {
  return extractPdfTextFromBuffer(fs.readFileSync(filePath));
}
