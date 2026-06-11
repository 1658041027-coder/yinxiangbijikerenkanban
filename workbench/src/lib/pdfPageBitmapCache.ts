import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  ensurePdfPageDisplayUrl,
  renderPdfPageToBitmap,
  type PdfPageRenderResult,
} from '@/lib/pdfPageRender';
import { setPdfScrollRenderingPaused } from '@/lib/pdfScrollRenderGate';

export type CachedPdfPageRender = PdfPageRenderResult;

const cache = new Map<string, CachedPdfPageRender>();
const renderingKeys = new Set<string>();
const renderWaiters = new Map<string, Array<() => void>>();
const sequentialControllers = new Map<string, { gen: number }>();
const sequentialPausedKeys = new Set<string>();
const pageReadyListeners = new Map<string, Set<(pageNum: number) => void>>();

function docScaleKey(docKey: string, scale: number) {
  return `${docKey}|s${scale.toFixed(2)}`;
}

function sequentialControlKey(docKey: string, scale: number) {
  return docScaleKey(docKey, scale);
}

function notifyRenderWaiters(key: string) {
  const waiters = renderWaiters.get(key) || [];
  renderWaiters.delete(key);
  for (const resolve of waiters) resolve();
}

function waitForRenderingKey(key: string) {
  if (!renderingKeys.has(key)) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const list = renderWaiters.get(key) || [];
    list.push(resolve);
    renderWaiters.set(key, list);
  });
}

function listenerKey(docKey: string, scale: number) {
  return docScaleKey(docKey, scale);
}

function notifyPageReady(docKey: string, scale: number, pageNum: number) {
  const set = pageReadyListeners.get(listenerKey(docKey, scale));
  if (!set) return;
  for (const fn of set) fn(pageNum);
}

export function subscribePdfPageReady(
  docKey: string,
  scale: number,
  listener: (pageNum: number) => void,
) {
  const key = listenerKey(docKey, scale);
  let set = pageReadyListeners.get(key);
  if (!set) {
    set = new Set();
    pageReadyListeners.set(key, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) pageReadyListeners.delete(key);
  };
}

export function buildPdfPageCacheKey(docKey: string, pageNum: number, scale: number) {
  return `${docKey}|p${pageNum}|s${scale.toFixed(2)}`;
}

export function hasCachedPdfPageRender(key: string) {
  return cache.has(key);
}

export function getCachedPdfPageRender(key: string): CachedPdfPageRender | null {
  const entry = cache.get(key);
  if (!entry) return null;
  cache.delete(key);
  cache.set(key, entry);
  return entry;
}

export function peekCachedPdfPageRender(key: string): CachedPdfPageRender | null {
  return cache.get(key) || null;
}

function revokeDisplayUrl(entry: CachedPdfPageRender | undefined) {
  if (entry?.displayUrl) {
    URL.revokeObjectURL(entry.displayUrl);
    entry.displayUrl = undefined;
  }
}

export function setCachedPdfPageRender(
  docKey: string,
  scale: number,
  pageNum: number,
  entry: CachedPdfPageRender,
) {
  const key = buildPdfPageCacheKey(docKey, pageNum, scale);
  const prev = cache.get(key);
  if (prev && prev !== entry) {
    revokeDisplayUrl(prev);
    prev.bitmap.close();
  }
  cache.delete(key);
  cache.set(key, entry);
  notifyPageReady(docKey, scale, pageNum);
  void ensurePdfPageDisplayUrl(entry).then(() => {
    notifyPageReady(docKey, scale, pageNum);
  }).catch(() => undefined);
}

export function releasePdfPageCacheForDocument(docKey: string) {
  const prefix = `${docKey}|`;
  for (const [key, entry] of cache.entries()) {
    if (key.startsWith(prefix)) {
      revokeDisplayUrl(entry);
      entry.bitmap.close();
      cache.delete(key);
    }
  }
  for (const key of [...pageReadyListeners.keys()]) {
    if (key.startsWith(`${docKey}|`)) pageReadyListeners.delete(key);
  }
}

/** 小文档打开后尽量全量预缓存，大文档预缓存前 N 页 */
const PREFETCH_ALL_PAGES_THRESHOLD = 8;
const PREFETCH_MAX_PAGES = 4;

export function countCachedPdfPages(docKey: string, scale: number, numPages: number) {
  let count = 0;
  for (let pageNum = 1; pageNum <= numPages; pageNum += 1) {
    const entry = peekCachedPdfPageRender(buildPdfPageCacheKey(docKey, pageNum, scale));
    if (entry?.displayUrl) count += 1;
  }
  return count;
}

/** 点击/打开后后台顺序预缓存（含 displayUrl），滚动时只读 img */
export function startInitialPdfDocumentPrefetch(
  pdf: PDFDocumentProxy,
  docKey: string,
  scale: number,
) {
  if (pdf.numPages <= 1) return;
  const prefetchPages = pdf.numPages <= PREFETCH_ALL_PAGES_THRESHOLD
    ? pdf.numPages - 1
    : Math.min(PREFETCH_MAX_PAGES, pdf.numPages - 1);
  startSequentialPdfPrefetch(pdf, docKey, scale, {
    fromPage: 2,
    toPage: 1 + prefetchPages,
    priorityBase: 140,
    withDisplayUrl: true,
  });
}

/** 滚动时暂停后台预载 */
export function setBackgroundPdfRenderingPaused(docKey: string, scale: number, paused: boolean) {
  const key = docScaleKey(docKey, scale);
  setPdfScrollRenderingPaused(paused);
  if (paused) sequentialPausedKeys.add(key);
  else sequentialPausedKeys.delete(key);
}

/** 渲染页 bitmap 并生成 displayUrl，供首屏直接显示 */
export async function ensurePdfPageReady(
  pdf: PDFDocumentProxy,
  docKey: string,
  scale: number,
  pageNum: number,
  priority = 5500,
) {
  await ensurePdfPageBitmap(pdf, docKey, scale, pageNum, priority);
  const key = buildPdfPageCacheKey(docKey, pageNum, scale);
  const cached = peekCachedPdfPageRender(key);
  if (!cached) return null;
  await ensurePdfPageDisplayUrl(cached);
  return cached;
}

export async function ensurePdfPageBitmap(
  pdf: PDFDocumentProxy,
  docKey: string,
  scale: number,
  pageNum: number,
  priority = 5500,
): Promise<boolean> {
  if (pageNum < 1 || pageNum > pdf.numPages) return false;
  const key = buildPdfPageCacheKey(docKey, pageNum, scale);
  if (hasCachedPdfPageRender(key)) return true;

  if (renderingKeys.has(key)) {
    await waitForRenderingKey(key);
    return hasCachedPdfPageRender(key);
  }

  renderingKeys.add(key);
  try {
    const render = await renderPdfPageToBitmap(pdf, pageNum, scale, priority);
    setCachedPdfPageRender(docKey, scale, pageNum, render);
    return true;
  } catch {
    return false;
  } finally {
    renderingKeys.delete(key);
    notifyRenderWaiters(key);
  }
}

export function cancelSequentialPdfPrefetch(docKey: string, scale: number) {
  const ctrlKey = sequentialControlKey(docKey, scale);
  const ctrl = sequentialControllers.get(ctrlKey);
  if (ctrl) ctrl.gen += 1;
  sequentialPausedKeys.delete(docScaleKey(docKey, scale));
}

export function setSequentialPdfPrefetchPaused(docKey: string, scale: number, paused: boolean) {
  setBackgroundPdfRenderingPaused(docKey, scale, paused);
}

function waitWhileSequentialPaused(ctrlKey: string, myGen: number) {
  return new Promise<void>((resolve) => {
    const tick = () => {
      if (sequentialControllers.get(ctrlKey)?.gen !== myGen) {
        resolve();
        return;
      }
      if (!sequentialPausedKeys.has(ctrlKey)) {
        resolve();
        return;
      }
      window.setTimeout(tick, 80);
    };
    tick();
  });
}

/** 后台顺序预载：一次一页，仅在空闲时执行 */
export function startSequentialPdfPrefetch(
  pdf: PDFDocumentProxy,
  docKey: string,
  scale: number,
  options?: { fromPage?: number; toPage?: number; priorityBase?: number; withDisplayUrl?: boolean },
) {
  const fromPage = Math.max(2, options?.fromPage ?? 2);
  const toPage = Math.min(pdf.numPages, options?.toPage ?? pdf.numPages);
  if (fromPage > toPage) return;

  const ctrlKey = sequentialControlKey(docKey, scale);
  let ctrl = sequentialControllers.get(ctrlKey);
  if (!ctrl) {
    ctrl = { gen: 0 };
    sequentialControllers.set(ctrlKey, ctrl);
  }
  const myGen = ctrl.gen + 1;
  ctrl.gen = myGen;

  const priorityBase = options?.priorityBase ?? 200;
  const withDisplayUrl = options?.withDisplayUrl ?? false;

  void (async () => {
    for (let pageNum = fromPage; pageNum <= toPage; pageNum += 1) {
      if (sequentialControllers.get(ctrlKey)?.gen !== myGen) return;
      if (sequentialPausedKeys.has(ctrlKey)) {
        await waitWhileSequentialPaused(ctrlKey, myGen);
        if (sequentialControllers.get(ctrlKey)?.gen !== myGen) return;
      }
      const cacheKey = buildPdfPageCacheKey(docKey, pageNum, scale);
      const cached = peekCachedPdfPageRender(cacheKey);
      if (cached?.displayUrl) continue;
      const priority = priorityBase - Math.min(pageNum, 50);
      if (withDisplayUrl) {
        await ensurePdfPageReady(pdf, docKey, scale, pageNum, priority);
      } else if (!hasCachedPdfPageRender(cacheKey)) {
        await ensurePdfPageBitmap(pdf, docKey, scale, pageNum, priority);
      }
      await new Promise<void>((r) => {
        window.requestIdleCallback?.(() => r(), { timeout: 200 })
          ?? window.setTimeout(r, 32);
      });
    }
  })();
}

export function firstUncachedPageFrom(
  docKey: string,
  scale: number,
  pdf: PDFDocumentProxy,
  fromPage: number,
): number {
  const start = Math.max(1, fromPage);
  for (let p = start; p <= pdf.numPages; p += 1) {
    if (!hasCachedPdfPageRender(buildPdfPageCacheKey(docKey, p, scale))) return p;
  }
  return pdf.numPages + 1;
}

/** 滚动停止后补齐视口附近（最多 2 页并行） */
export function prefetchPdfPagesNear(
  pdf: PDFDocumentProxy,
  docKey: string,
  scale: number,
  centerPage: number,
  ahead = 3,
  behind = 1,
) {
  if (sequentialPausedKeys.has(docScaleKey(docKey, scale))) return;
  const pages: number[] = [];
  for (let p = centerPage; p <= Math.min(pdf.numPages, centerPage + ahead); p += 1) pages.push(p);
  for (let p = centerPage - 1; p >= Math.max(1, centerPage - behind); p -= 1) pages.push(p);
  const unique = [...new Set(pages)].sort((a, b) => Math.abs(a - centerPage) - Math.abs(b - centerPage));
  for (const pageNum of unique.slice(0, 6)) {
    void ensurePdfPageReady(
      pdf,
      docKey,
      scale,
      pageNum,
      4800 - Math.abs(pageNum - centerPage) * 80,
    );
  }
}

export function prefetchPdfPageBitmaps(
  pdf: PDFDocumentProxy,
  docKey: string,
  scale: number,
  pages: number[],
  priorityBase = 300,
) {
  if (sequentialPausedKeys.has(docScaleKey(docKey, scale))) return;
  const unique = [...new Set(pages)].filter((n) => n >= 1 && n <= pdf.numPages);
  for (const pageNum of unique) {
    void ensurePdfPageBitmap(pdf, docKey, scale, pageNum, priorityBase - pageNum);
  }
}
