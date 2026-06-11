import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { cancelRenderTask, waitCanvasRelease } from '@/lib/pdfCanvasLock';
import { buildPdfCacheKey, isPdfDocumentAlive } from '@/lib/pdfDocumentCache';
import { invalidateKnowledgePdfCache, loadKnowledgePdfDocument } from '@/lib/knowledgePdfLoad';
import {
  buildPdfPageCacheKey,
  cancelSequentialPdfPrefetch,
  countCachedPdfPages,
  ensurePdfPageReady,
  firstUncachedPageFrom,
  peekCachedPdfPageRender,
  prefetchPdfPagesNear,
  setBackgroundPdfRenderingPaused,
  startSequentialPdfPrefetch,
  subscribePdfPageReady,
} from '@/lib/pdfPageBitmapCache';
import {
  DEFAULT_PDF_PREVIEW_SCALE,
  ensurePdfPageDisplayUrl,
  pdfPageRenderErrorMessage,
} from '@/lib/pdfPageRender';
import { isPdfRenderCancelled, pdfLoadErrorMessage } from '@/lib/pdfJs';
import { isPdfScrollRenderingPaused, waitForPdfScrollIdle } from '@/lib/pdfScrollRenderGate';
import type { KnowledgeItemRow } from '@/lib/knowledgeFilePreview';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';

const MIN_SCALE = 0.5;
const MAX_SCALE = 3;
const SCALE_STEP = 0.15;
const PAGE_GAP = 16;
const VISIBLE_BUFFER = 2;
const SCROLL_RANGE_THROTTLE_MS = 48;
const SCROLL_IDLE_MS = 220;
const PAGE_HEIGHT_LOCK_THRESHOLD = 4;
const RENDER_RETRY_MAX = 3;
const RENDER_RETRY_DELAY_MS = 80;
const LAZY_ROOT_MARGIN = '320px 0px';
const EAGER_PAGE_COUNT = 2;
const SEQUENTIAL_PREFETCH_PRIORITY = 140;
/** A4 默认尺寸（pt），用于首屏占位，避免等测量完成才挂载页面 */
const PDF_A4_HEIGHT_PT = 841.89;
/** 超过此页数启用虚拟滚动 */
const VIRTUAL_SCROLL_PAGE_THRESHOLD = 12;
const VISIBLE_PAGE_PRIORITY = 5600;
const SEQUENTIAL_PREFETCH_AHEAD = 4;

type PageRenderStatus = 'idle' | 'loading' | 'done' | 'error';

function renderPriority(pageNum: number, focusPage: number) {
  return VISIBLE_PAGE_PRIORITY - Math.min(300, Math.abs(pageNum - focusPage) * 30) - pageNum;
}

/** 按 PDF 视口估算单页占位高度（缩放后允许超出容器宽度） */
function estimatePageHeight(scale: number) {
  return Math.ceil(PDF_A4_HEIGHT_PT * scale);
}

function PdfPage({
  pdf,
  pageNum,
  scale,
  priority,
  pageHeight,
  scrollRoot,
  docCacheKey,
  eager,
}: {
  pdf: PDFDocumentProxy;
  pageNum: number;
  scale: number;
  priority: number;
  pageHeight: number;
  scrollRoot: RefObject<HTMLDivElement | null>;
  docCacheKey: string;
  eager?: boolean;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const renderGenRef = useRef(0);
  const priorityRef = useRef(priority);
  priorityRef.current = priority;
  const [visible, setVisible] = useState(Boolean(eager));
  const [displayUrl, setDisplayUrl] = useState<string | null>(null);
  const [imgSize, setImgSize] = useState<{ w: number; h: number } | null>(null);
  const [status, setStatus] = useState<PageRenderStatus>(eager ? 'loading' : 'idle');
  const [errorHint, setErrorHint] = useState('');
  const [retryTick, setRetryTick] = useState(0);

  const applyCachedRender = useCallback((pageCacheKey: string) => {
    const cached = peekCachedPdfPageRender(pageCacheKey);
    if (!cached) return false;
    setImgSize({ w: cached.cssWidth, h: cached.cssHeight });
    if (cached.displayUrl) {
      setDisplayUrl(cached.displayUrl);
      setStatus('done');
      setErrorHint('');
      return true;
    }
    void ensurePdfPageDisplayUrl(cached).then((url) => {
      setDisplayUrl(url);
      setStatus('done');
      setErrorHint('');
    }).catch(() => undefined);
    return false;
  }, []);

  useEffect(() => {
    if (eager) {
      setVisible(true);
      return undefined;
    }
    const el = wrapRef.current;
    const root = scrollRoot.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setVisible(true);
      },
      { root, rootMargin: LAZY_ROOT_MARGIN, threshold: 0.01 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [eager, scrollRoot]);

  useEffect(() => {
    if (!visible) return undefined;
    const pageCacheKey = buildPdfPageCacheKey(docCacheKey, pageNum, scale);
    applyCachedRender(pageCacheKey);
    return subscribePdfPageReady(docCacheKey, scale, (readyPage) => {
      if (readyPage === pageNum) applyCachedRender(pageCacheKey);
    });
  }, [visible, docCacheKey, pageNum, scale, applyCachedRender]);

  useEffect(() => {
    if (!visible) return undefined;

    let cancelled = false;

    const cancelActiveTask = async () => {
      const task = renderTaskRef.current;
      if (!task) return;
      renderTaskRef.current = null;
      await cancelRenderTask(task);
      await waitCanvasRelease();
    };

    const run = async () => {
      const gen = renderGenRef.current + 1;
      renderGenRef.current = gen;

      const pageCacheKey = buildPdfPageCacheKey(docCacheKey, pageNum, scale);
      if (applyCachedRender(pageCacheKey)) return;

      setStatus('loading');
      setErrorHint('');
      for (let attempt = 0; attempt < RENDER_RETRY_MAX; attempt += 1) {
        if (cancelled || gen !== renderGenRef.current) return;
        if (renderTaskRef.current || attempt > 0) {
          await cancelActiveTask();
        }
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, RENDER_RETRY_DELAY_MS * attempt));
        }
        if (cancelled || gen !== renderGenRef.current) return;
        try {
          if (!isPdfDocumentAlive(pdf)) {
            throw new Error('PDF 文档已关闭，请重新打开');
          }
          if (!peekCachedPdfPageRender(pageCacheKey) && isPdfScrollRenderingPaused()) {
            await waitForPdfScrollIdle();
            if (cancelled || gen !== renderGenRef.current) return;
            if (applyCachedRender(pageCacheKey)) return;
          }
          const renderPriority = Math.max(priorityRef.current, VISIBLE_PAGE_PRIORITY);
          await ensurePdfPageReady(pdf, docCacheKey, scale, pageNum, renderPriority);
          if (cancelled || gen !== renderGenRef.current) return;
          applyCachedRender(pageCacheKey);
          return;
        } catch (err) {
          if (cancelled || gen !== renderGenRef.current) return;
          if (isPdfRenderCancelled(err) && attempt < RENDER_RETRY_MAX - 1) {
            await waitCanvasRelease();
            continue;
          }
          if (attempt < RENDER_RETRY_MAX - 1) {
            await waitCanvasRelease();
            continue;
          }
          setErrorHint(pdfPageRenderErrorMessage(err));
          setStatus('error');
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
      renderGenRef.current += 1;
      void cancelActiveTask();
    };
  }, [visible, pdf, pageNum, scale, retryTick, docCacheKey, applyCachedRender]);

  const placeholderHeight = pageHeight > 0 ? pageHeight : undefined;
  const slotStyle = placeholderHeight
    ? { height: placeholderHeight, minHeight: placeholderHeight, maxHeight: placeholderHeight }
    : undefined;

  return (
    <div
      ref={wrapRef}
      className="knowledge-pdf-page"
      style={slotStyle}
    >
      {displayUrl ? (
        <img
          src={displayUrl}
          alt={`第 ${pageNum} 页`}
          className="knowledge-pdf-page-img"
          width={imgSize?.w}
          height={imgSize?.h}
          style={imgSize ? { width: imgSize.w, height: imgSize.h } : undefined}
          decoding="async"
          draggable={false}
        />
      ) : (
        <div className="knowledge-pdf-page-placeholder" aria-hidden />
      )}
      {status === 'loading' ? (
        <div className="knowledge-pdf-page-overlay" aria-hidden>加载中…</div>
      ) : null}
      {status === 'error' ? (
        <div className="knowledge-pdf-page-overlay knowledge-pdf-page-overlay--error">
          <span>{errorHint || '本页渲染失败'}</span>
          <button
            type="button"
            className="btn-sm"
            onClick={() => {
              setRetryTick((t) => t + 1);
              setVisible(true);
            }}
          >
            重试
          </button>
        </div>
      ) : null}
      <span className="knowledge-pdf-page-num">{pageNum}</span>
    </div>
  );
}

const PdfPageMemo = memo(PdfPage, (prev, next) => (
  prev.pageNum === next.pageNum
  && prev.scale === next.scale
  && prev.pageHeight === next.pageHeight
  && prev.priority === next.priority
  && prev.eager === next.eager
  && prev.docCacheKey === next.docCacheKey
  && prev.pdf === next.pdf
));

/**
 * 知识库 PDF 预览 — PDF.js 渲染；桌面版走 knowledge-file 协议流式读取并缓存文档
 */
export function KnowledgePdfViewer({
  item,
  hint = '只读预览 · PDF.js 渲染（兼容 PDF 1.x–2.x）',
  initialPage,
}: {
  item: KnowledgeItemRow;
  hint?: string;
  initialPage?: number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(DEFAULT_PDF_PREVIEW_SCALE);
  const [pageInput, setPageInput] = useState('1');
  const [pageHeight, setPageHeight] = useState(0);
  const [visibleRange, setVisibleRange] = useState({ start: 1, end: 4 });
  const [cachedPageCount, setCachedPageCount] = useState(0);
  const scaleDebounceRef = useRef(0);
  const scaleSyncReadyRef = useRef(false);
  const pageHeightRef = useRef(0);
  const pageHeightLockedRef = useRef(false);
  const visibleRangeRef = useRef(visibleRange);
  const scrollIdleTimerRef = useRef(0);
  const scrollThrottleRef = useRef(0);
  const isScrollingRef = useRef(false);
  const jumpTargetRef = useRef<number | null>(null);

  visibleRangeRef.current = visibleRange;

  const zoomIn = useCallback(() => {
    setScale((s) => Math.min(MAX_SCALE, +(s + SCALE_STEP).toFixed(2)));
  }, []);

  const zoomOut = useCallback(() => {
    setScale((s) => Math.max(MIN_SCALE, +(s - SCALE_STEP).toFixed(2)));
  }, []);

  const resetZoom = useCallback(() => setScale(DEFAULT_PDF_PREVIEW_SCALE), []);

  const jumpToPage = useCallback((raw: string) => {
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n) || n < 1 || numPages <= 0) return;
    const page = Math.min(Math.max(1, n), numPages);
    setPageInput(String(page));

    if (numPages <= VIRTUAL_SCROLL_PAGE_THRESHOLD) {
      const target = scrollRef.current?.querySelector(`[data-pdf-page="${page}"]`);
      target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    jumpTargetRef.current = page;
    setVisibleRange({
      start: Math.max(1, page - VISIBLE_BUFFER),
      end: Math.min(numPages, page + VISIBLE_BUFFER),
    });
  }, [numPages]);

  const updateVisibleRange = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !pageHeight || numPages <= 0) return;
    const unit = pageHeight + PAGE_GAP;
    const scrollTop = el.scrollTop;
    const currentPage = Math.max(1, Math.floor(scrollTop / unit) + 1);
    const viewportEnd = Math.min(numPages, Math.ceil((scrollTop + el.clientHeight) / unit));
    const nextStart = Math.max(1, currentPage - VISIBLE_BUFFER);
    const nextEnd = Math.min(numPages, viewportEnd + VISIBLE_BUFFER);

    setVisibleRange((prev) => {
      if (prev.start === nextStart && prev.end === nextEnd) return prev;
      return { start: nextStart, end: nextEnd };
    });
  }, [numPages, pageHeight]);

  const applyPageHeight = useCallback((nextHeight: number) => {
    if (nextHeight <= 0) return;
    const el = scrollRef.current;
    const prevHeight = pageHeightRef.current;

    if (pageHeightLockedRef.current) {
      if (Math.abs(nextHeight - prevHeight) <= PAGE_HEIGHT_LOCK_THRESHOLD) return;
    } else if (prevHeight > 0 && Math.abs(nextHeight - prevHeight) <= PAGE_HEIGHT_LOCK_THRESHOLD) {
      pageHeightLockedRef.current = true;
      return;
    }

    pageHeightRef.current = nextHeight;
    setPageHeight(nextHeight);
    if (!pageHeightLockedRef.current && nextHeight > 0) {
      pageHeightLockedRef.current = true;
    }

    if (!el || prevHeight <= 0 || prevHeight === nextHeight) return;
    if (Math.abs(nextHeight - prevHeight) <= PAGE_HEIGHT_LOCK_THRESHOLD) return;

    const oldUnit = prevHeight + PAGE_GAP;
    const newUnit = nextHeight + PAGE_GAP;
    const pageIndex = Math.max(0, Math.round(el.scrollTop / oldUnit));
    requestAnimationFrame(() => {
      el.scrollTop = Math.max(0, pageIndex * newUnit);
    });
  }, []);

  const measurePageHeight = useCallback(async (doc: PDFDocumentProxy, nextScale: number) => {
    const page = await doc.getPage(1);
    const viewport = page.getViewport({ scale: nextScale });
    applyPageHeight(Math.ceil(viewport.height));
  }, [applyPageHeight]);

  const focusPage = useMemo(
    () => Math.max(1, Math.floor((visibleRange.start + visibleRange.end) / 2)),
    [visibleRange.start, visibleRange.end],
  );

  const [renderScale, setRenderScale] = useState(DEFAULT_PDF_PREVIEW_SCALE);
  const docCacheKey = useMemo(() => buildPdfCacheKey(item), [item.id]);

  useEffect(() => {
    if (!pdf) return undefined;
    window.clearTimeout(scaleDebounceRef.current);
    if (!scaleSyncReadyRef.current) {
      scaleSyncReadyRef.current = true;
      setRenderScale(scale);
      return undefined;
    }
    scaleDebounceRef.current = window.setTimeout(() => {
      setRenderScale(scale);
    }, 120);
    return () => window.clearTimeout(scaleDebounceRef.current);
  }, [pdf, scale]);

  useEffect(() => {
    let cancelled = false;

    setLoading(true);
    setError('');
    setPdf(null);
    setNumPages(0);
    setPageHeight(0);
    pageHeightLockedRef.current = false;

    void (async () => {
      const applyLoadedDoc = (doc: PDFDocumentProxy) => {
        scaleSyncReadyRef.current = false;
        setScale(DEFAULT_PDF_PREVIEW_SCALE);
        setRenderScale(DEFAULT_PDF_PREVIEW_SCALE);
        setPdf(doc);
        setNumPages(doc.numPages);
        setPageInput('1');
        setError('');
        const cacheKey = buildPdfCacheKey(item);
        const estHeight = estimatePageHeight(DEFAULT_PDF_PREVIEW_SCALE);
        pageHeightRef.current = estHeight;
        setPageHeight(estHeight);
        setVisibleRange({
          start: 1,
          end: doc.numPages <= VIRTUAL_SCROLL_PAGE_THRESHOLD
            ? doc.numPages
            : Math.min(doc.numPages, EAGER_PAGE_COUNT + VISIBLE_BUFFER),
        });
        setLoading(false);
        requestAnimationFrame(() => {
          scrollRef.current?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
        });
        void ensurePdfPageReady(doc, cacheKey, DEFAULT_PDF_PREVIEW_SCALE, 1, 5500).then((page1) => {
          if (cancelled || !page1) return;
          pageHeightRef.current = page1.cssHeight;
          setPageHeight(page1.cssHeight);
          pageHeightLockedRef.current = true;
        }).catch(() => undefined);
      };

      try {
        const doc = await loadKnowledgePdfDocument(item);
        if (cancelled) return;
        applyLoadedDoc(doc);
      } catch (err) {
        if (cancelled) return;
        invalidateKnowledgePdfCache(item);
        try {
          const doc = await loadKnowledgePdfDocument(item);
          if (cancelled) return;
          applyLoadedDoc(doc);
        } catch (retryErr) {
          if (cancelled) return;
          setError(pdfLoadErrorMessage(retryErr));
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [item.id, item.file_path, applyPageHeight]);

  useEffect(() => {
    if (!pdf || renderScale <= 0) return undefined;
    pageHeightLockedRef.current = false;
    void measurePageHeight(pdf, renderScale).catch(() => undefined);
    return undefined;
  }, [pdf, renderScale, measurePageHeight]);

  useEffect(() => {
    if (!pageHeight || numPages <= VIRTUAL_SCROLL_PAGE_THRESHOLD) return undefined;
    updateVisibleRange();
    return undefined;
  }, [updateVisibleRange, numPages, pageHeight]);

  useEffect(() => {
    if (!pdf || loading || numPages <= VIRTUAL_SCROLL_PAGE_THRESHOLD) return undefined;
    updateVisibleRange();
  }, [pdf, loading, numPages, updateVisibleRange]);

  useEffect(() => {
    if (!initialPage || !pdf || loading || numPages <= 0) return undefined;
    const page = Math.min(Math.max(1, initialPage), numPages);
    setPageInput(String(page));
    const timer = window.setTimeout(() => {
      jumpToPage(String(page));
    }, 120);
    return () => window.clearTimeout(timer);
  }, [initialPage, pdf, loading, numPages, jumpToPage]);

  useLayoutEffect(() => {
    const page = jumpTargetRef.current;
    if (page == null || !scrollRef.current) return;
    jumpTargetRef.current = null;
    const unit = (pageHeightRef.current || estimatePageHeight(scale)) + PAGE_GAP;
    scrollRef.current.scrollTop = (page - 1) * unit;
    if (pdf) {
      void ensurePdfPageReady(pdf, docCacheKey, renderScale, page, VISIBLE_PAGE_PRIORITY);
      prefetchPdfPagesNear(pdf, docCacheKey, renderScale, page, 5, 2);
    }
  }, [visibleRange, pdf, docCacheKey, renderScale, scale]);

  const resumeSequentialPrefetch = useCallback(() => {
    if (!pdf || numPages < 2 || isScrollingRef.current) return;
    const center = Math.max(1, Math.floor((visibleRangeRef.current.start + visibleRangeRef.current.end) / 2));
    const from = firstUncachedPageFrom(docCacheKey, renderScale, pdf, Math.max(2, center - 1));
    const toPage = Math.min(numPages, center + SEQUENTIAL_PREFETCH_AHEAD);
    if (from > toPage) return;
    startSequentialPdfPrefetch(pdf, docCacheKey, renderScale, {
      fromPage: from,
      toPage,
      priorityBase: SEQUENTIAL_PREFETCH_PRIORITY,
      withDisplayUrl: true,
    });
  }, [pdf, numPages, docCacheKey, renderScale]);

  useEffect(() => {
    if (!pdf || loading || numPages <= 0) return undefined;
    let timer = 0;
    const updateCacheCount = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setCachedPageCount(countCachedPdfPages(docCacheKey, renderScale, numPages));
      }, 350);
    };
    updateCacheCount();
    return subscribePdfPageReady(docCacheKey, renderScale, updateCacheCount);
  }, [pdf, loading, numPages, docCacheKey, renderScale]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !pdf || numPages <= 1) return undefined;
    let raf = 0;
    const onScroll = () => {
      isScrollingRef.current = true;
      setBackgroundPdfRenderingPaused(docCacheKey, renderScale, true);
      window.clearTimeout(scrollIdleTimerRef.current);
      scrollIdleTimerRef.current = window.setTimeout(() => {
        isScrollingRef.current = false;
        setBackgroundPdfRenderingPaused(docCacheKey, renderScale, false);
        updateVisibleRange();
        const center = Math.max(1, Math.floor((visibleRangeRef.current.start + visibleRangeRef.current.end) / 2));
        prefetchPdfPagesNear(pdf, docCacheKey, renderScale, center, 5, 2);
        resumeSequentialPrefetch();
      }, SCROLL_IDLE_MS);

      const now = performance.now();
      if (now - scrollThrottleRef.current < SCROLL_RANGE_THROTTLE_MS) return;
      scrollThrottleRef.current = now;
      if (numPages > VIRTUAL_SCROLL_PAGE_THRESHOLD) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(updateVisibleRange);
      }
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(scrollIdleTimerRef.current);
      el.removeEventListener('scroll', onScroll);
      isScrollingRef.current = false;
      setBackgroundPdfRenderingPaused(docCacheKey, renderScale, false);
    };
  }, [updateVisibleRange, numPages, pdf, docCacheKey, renderScale, resumeSequentialPrefetch]);

  useEffect(() => {
    if (!pdf || loading || numPages <= 0) return undefined;
    return () => {
      cancelSequentialPdfPrefetch(docCacheKey, renderScale);
      setBackgroundPdfRenderingPaused(docCacheKey, renderScale, false);
    };
  }, [pdf, loading, numPages, docCacheKey, renderScale]);

  if (loading) {
    return <div className="knowledge-pdf-viewer knowledge-pdf-viewer--loading">PDF 加载中…</div>;
  }

  if (error || !pdf) {
    return (
      <div className="knowledge-pdf-viewer knowledge-pdf-viewer--error">
        <p>{error || '无法加载 PDF'}</p>
        <p className="knowledge-pdf-error-hint">可尝试「替换文件」重新导入，或下载后在本地阅读器中打开。</p>
      </div>
    );
  }

  const useVirtualScroll = numPages > VIRTUAL_SCROLL_PAGE_THRESHOLD;
  const unitHeight = pageHeight > 0 ? pageHeight + PAGE_GAP : 0;
  const topSpacer = useVirtualScroll && unitHeight > 0 ? (visibleRange.start - 1) * unitHeight : 0;
  const bottomSpacer = useVirtualScroll && unitHeight > 0 ? (numPages - visibleRange.end) * unitHeight : 0;
  const pagesToRender = useVirtualScroll
    ? (visibleRange.end >= visibleRange.start
      ? Array.from({ length: visibleRange.end - visibleRange.start + 1 }, (_, i) => visibleRange.start + i)
      : [])
    : Array.from({ length: numPages }, (_, i) => i + 1);

  return (
    <div className="knowledge-pdf-viewer">
      <p className="knowledge-readonly-hint">{hint}</p>
      <div className="knowledge-pdf-toolbar">
        <div className="knowledge-pdf-toolbar-group">
          <button type="button" className="btn-sm" onClick={zoomOut} title="缩小">−</button>
          <span className="knowledge-pdf-scale">{Math.round(scale * 100)}%</span>
          <button type="button" className="btn-sm" onClick={zoomIn} title="放大">+</button>
          <button type="button" className="btn-sm" onClick={resetZoom} title="重置缩放">100%</button>
        </div>
        <div className="knowledge-pdf-toolbar-group">
          <span className="knowledge-pdf-page-count">共 {numPages} 页</span>
          {cachedPageCount < numPages ? (
            <span className="knowledge-pdf-cache-progress">缓存 {cachedPageCount}/{numPages}</span>
          ) : null}
          <label className="knowledge-pdf-jump">
            跳转
            <input
              className="input-sm knowledge-pdf-jump-input"
              type="number"
              min={1}
              max={numPages}
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') jumpToPage(pageInput);
              }}
            />
          </label>
          <button type="button" className="btn-sm" onClick={() => jumpToPage(pageInput)}>前往</button>
        </div>
      </div>
      <div ref={scrollRef} className="knowledge-pdf-pages">
        <>
          {topSpacer > 0 ? <div className="knowledge-pdf-spacer" style={{ height: topSpacer }} aria-hidden /> : null}
          {pagesToRender.map((pageNum) => (
            <div key={pageNum} data-pdf-page={pageNum}>
              <PdfPageMemo
                pdf={pdf}
                pageNum={pageNum}
                scale={renderScale}
                pageHeight={pageHeight}
                scrollRoot={scrollRef}
                docCacheKey={docCacheKey}
                eager={pageNum <= EAGER_PAGE_COUNT}
                priority={renderPriority(pageNum, focusPage)}
              />
            </div>
          ))}
          {bottomSpacer > 0 ? <div className="knowledge-pdf-spacer" style={{ height: bottomSpacer }} aria-hidden /> : null}
        </>
      </div>
    </div>
  );
}
