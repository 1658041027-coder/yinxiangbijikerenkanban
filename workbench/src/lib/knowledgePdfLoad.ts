import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  isLocalDiskKnowledgePath,
  loadKnowledgeItemFile,
  toKnowledgePdfPreviewUrl,
  type KnowledgeItemRow,
} from '@/lib/knowledgeFilePreview';
import {
  buildPdfCacheKey,
  getCachedPdfDocument,
  isPdfDocumentAlive,
  releaseCachedPdfDocument,
  setCachedPdfDocument,
  setPdfBlobUrl,
} from '@/lib/pdfDocumentCache';
import { loadPdfDocument, loadPdfDocumentFromUrl, warmPdfWorker } from '@/lib/pdfJs';
import { isDesktopRuntime } from '@/lib/api';

const inFlight = new Map<string, Promise<PDFDocumentProxy>>();

async function loadPdfFromFile(file: File, cacheKey: string): Promise<PDFDocumentProxy> {
  const url = URL.createObjectURL(file);
  setPdfBlobUrl(cacheKey, url);
  return loadPdfDocumentFromUrl(url);
}

export async function loadKnowledgePdfDocument(
  item: KnowledgeItemRow,
  options?: { file?: File },
): Promise<PDFDocumentProxy> {
  await warmPdfWorker();

  const cacheKey = buildPdfCacheKey(item);
  const cached = getCachedPdfDocument(cacheKey);
  if (cached) return cached;

  const pending = inFlight.get(cacheKey);
  if (pending) return pending;

  const path = (item.file_path || '').trim();
  const memoryFile = options?.file;
  if (!path && !(memoryFile && memoryFile.size > 0)) {
    throw new Error('missing file');
  }

  const task = (async () => {
    let doc: PDFDocumentProxy | null = null;

    if (memoryFile && memoryFile.size > 0) {
      doc = await loadPdfFromFile(memoryFile, cacheKey);
    }

    if (!doc && isDesktopRuntime() && isLocalDiskKnowledgePath(path)) {
      const previewUrl = toKnowledgePdfPreviewUrl(path);
      if (previewUrl) {
        try {
          doc = await loadPdfDocumentFromUrl(previewUrl);
        } catch {
          doc = null;
        }
      }
    }

    if (!doc) {
      const file = await loadKnowledgeItemFile(item);
      if (file.size > 0) {
        doc = await loadPdfFromFile(file, cacheKey);
      } else {
        const data = new Uint8Array(await file.arrayBuffer());
        doc = await loadPdfDocument(data);
      }
    }

    if (!isPdfDocumentAlive(doc)) {
      throw new Error('PDF 文档解析失败');
    }

    setCachedPdfDocument(cacheKey, doc);
    return doc;
  })();

  inFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    inFlight.delete(cacheKey);
  }
}

export function invalidateKnowledgePdfCache(item: KnowledgeItemRow) {
  releaseCachedPdfDocument(buildPdfCacheKey(item));
}
