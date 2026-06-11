import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { KnowledgeItemRow } from '@/lib/knowledgeFilePreview';
import { releasePdfPageCacheForDocument } from '@/lib/pdfPageBitmapCache';

const MAX_CACHED = 4;
const cache = new Map<string, PDFDocumentProxy>();
const blobUrls = new Map<string, string>();

export function buildPdfCacheKey(item: KnowledgeItemRow) {
  return `pdf|${item.id}`;
}

export function isPdfDocumentAlive(doc: PDFDocumentProxy | null | undefined) {
  const destroyed = (doc as { destroyed?: boolean } | null)?.destroyed;
  return Boolean(doc && !destroyed);
}

export function takePdfBlobUrl(key: string) {
  return blobUrls.get(key) || '';
}

export function setPdfBlobUrl(key: string, url: string) {
  const prev = blobUrls.get(key);
  if (prev && prev !== url) {
    URL.revokeObjectURL(prev);
  }
  blobUrls.set(key, url);
}

export function revokePdfBlobUrl(key: string) {
  const url = blobUrls.get(key);
  if (url) {
    URL.revokeObjectURL(url);
    blobUrls.delete(key);
  }
}

export function getCachedPdfDocument(key: string): PDFDocumentProxy | null {
  const doc = cache.get(key);
  if (!doc) return null;
  if (!isPdfDocumentAlive(doc)) {
    cache.delete(key);
    revokePdfBlobUrl(key);
    return null;
  }
  cache.delete(key);
  cache.set(key, doc);
  return doc;
}

export function setCachedPdfDocument(key: string, doc: PDFDocumentProxy) {
  if (cache.has(key)) {
    const prev = cache.get(key);
    if (prev && prev !== doc && isPdfDocumentAlive(prev)) {
      prev.destroy();
    }
    cache.delete(key);
  } else if (cache.size >= MAX_CACHED) {
    const oldest = cache.keys().next().value;
    if (oldest) {
      releaseCachedPdfDocument(oldest);
    }
  }
  cache.set(key, doc);
}

export function releaseCachedPdfDocument(key: string) {
  const doc = cache.get(key);
  if (doc && isPdfDocumentAlive(doc)) {
    doc.destroy();
  }
  cache.delete(key);
  revokePdfBlobUrl(key);
  releasePdfPageCacheForDocument(key);
}
