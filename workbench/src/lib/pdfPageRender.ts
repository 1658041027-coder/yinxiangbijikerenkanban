import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { isPdfDocumentAlive } from '@/lib/pdfDocumentCache';
import { runOnCanvas } from '@/lib/pdfCanvasLock';
import { isPdfRenderCancelled } from '@/lib/pdfJs';
import { runPdfRenderTask } from '@/lib/pdfRenderPool';
import { runWithScrollGate } from '@/lib/pdfScrollRenderGate';

const MAX_CANVAS_EDGE = 8192;
/** 预览用较低 DPR，显著降低渲染耗时与内存 */
const MAX_OUTPUT_DPR = 1.25;

export const DEFAULT_PDF_PREVIEW_SCALE = 1.2;

export type PdfPageRenderResult = {
  bitmap: ImageBitmap;
  cssWidth: number;
  cssHeight: number;
  displayUrl?: string;
};

async function createDisplayUrlFromBitmap(bitmap: ImageBitmap): Promise<string> {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d unavailable');
    ctx.drawImage(bitmap, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    return URL.createObjectURL(blob);
  }
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas 2d unavailable');
  ctx.drawImage(bitmap, 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/jpeg', 0.9);
  });
  return URL.createObjectURL(blob);
}

export async function ensurePdfPageDisplayUrl(render: PdfPageRenderResult): Promise<string> {
  if (render.displayUrl) return render.displayUrl;
  render.displayUrl = await createDisplayUrlFromBitmap(render.bitmap);
  return render.displayUrl;
}

function clampCanvasSize(width: number, height: number) {
  const maxEdge = Math.max(width, height);
  if (maxEdge <= MAX_CANVAS_EDGE) return { width, height, ratio: 1 };
  const ratio = MAX_CANVAS_EDGE / maxEdge;
  return {
    width: Math.floor(width * ratio),
    height: Math.floor(height * ratio),
    ratio,
  };
}

function pdfOutputPixelRatio() {
  if (typeof window === 'undefined') return 1;
  return Math.min(Math.max(window.devicePixelRatio || 1, 1), MAX_OUTPUT_DPR);
}

type PageLayout = {
  cssWidth: number;
  cssHeight: number;
  pixelWidth: number;
  pixelHeight: number;
  finalViewport: ReturnType<import('pdfjs-dist').PDFPageProxy['getViewport']>;
};

async function resolvePageLayout(
  pdf: PDFDocumentProxy,
  pageNum: number,
  scale: number,
): Promise<{ page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>; layout: PageLayout }> {
  const page = await pdf.getPage(pageNum);
  const dpr = pdfOutputPixelRatio();
  const logicalViewport = page.getViewport({ scale });
  const renderScale = scale * dpr;
  const renderViewport = page.getViewport({ scale: renderScale });
  const baseW = Math.floor(renderViewport.width);
  const baseH = Math.floor(renderViewport.height);
  const { width, height, ratio: clampRatio } = clampCanvasSize(baseW, baseH);
  const cssWidth = Math.floor(logicalViewport.width * clampRatio);
  const cssHeight = Math.floor(logicalViewport.height * clampRatio);
  const finalRenderScale = renderScale * clampRatio;
  const finalViewport = page.getViewport({ scale: finalRenderScale });
  return {
    page,
    layout: {
      cssWidth,
      cssHeight,
      pixelWidth: width,
      pixelHeight: height,
      finalViewport,
    },
  };
}

function createOffscreenCanvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(width, height);
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function renderPageToCanvasLike(
  page: Awaited<ReturnType<PDFDocumentProxy['getPage']>>,
  layout: PageLayout,
  canvas: OffscreenCanvas | HTMLCanvasElement,
  onTask?: (task: RenderTask | null) => void,
) {
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('canvas 2d unavailable');
  if ('width' in canvas && canvas instanceof HTMLCanvasElement) {
    canvas.width = layout.pixelWidth;
    canvas.height = layout.pixelHeight;
  } else {
    canvas.width = layout.pixelWidth;
    canvas.height = layout.pixelHeight;
  }
  const task = page.render({ canvasContext: ctx as CanvasRenderingContext2D, viewport: layout.finalViewport });
  onTask?.(task);
  try {
    await task.promise;
  } finally {
    onTask?.(null);
  }
}

export function pdfPageRenderErrorMessage(err: unknown) {
  if (!(err instanceof Error)) return '渲染失败';
  if (isPdfRenderCancelled(err)) return '';
  const msg = err.message || '';
  if (/same canvas/i.test(msg)) return '画布被占用，请点重试';
  if (/memory|allocation|canvas/i.test(msg)) return '页面过大，请缩小缩放比例后重试';
  return msg.length > 80 ? `${msg.slice(0, 80)}…` : msg;
}

export function applyPdfPageRenderToCanvas(canvas: HTMLCanvasElement, render: PdfPageRenderResult) {
  canvas.width = render.bitmap.width;
  canvas.height = render.bitmap.height;
  canvas.style.width = `${render.cssWidth}px`;
  canvas.style.height = `${render.cssHeight}px`;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('canvas 2d unavailable');
  ctx.drawImage(render.bitmap, 0, 0);
}

export async function renderPdfPageToBitmap(
  pdf: PDFDocumentProxy,
  pageNum: number,
  scale: number,
  priority: number,
  onTask?: (task: RenderTask | null) => void,
): Promise<PdfPageRenderResult> {
  if (!isPdfDocumentAlive(pdf)) {
    throw new Error('PDF 文档已关闭，请重新打开');
  }

  return runWithScrollGate(priority, () => runPdfRenderTask(priority, async () => {
    const { page, layout } = await resolvePageLayout(pdf, pageNum, scale);
    const offscreen = createOffscreenCanvas(layout.pixelWidth, layout.pixelHeight);
    await renderPageToCanvasLike(page, layout, offscreen, onTask);
    const bitmap = await createImageBitmap(offscreen);
    return {
      bitmap,
      cssWidth: layout.cssWidth,
      cssHeight: layout.cssHeight,
    };
  }));
}

export async function renderPdfPageToCanvas(
  pdf: PDFDocumentProxy,
  pageNum: number,
  scale: number,
  canvas: HTMLCanvasElement,
  priority: number,
  onTask?: (task: RenderTask | null) => void,
): Promise<void> {
  if (!isPdfDocumentAlive(pdf)) {
    throw new Error('PDF 文档已关闭，请重新打开');
  }

  await runWithScrollGate(priority, () => runOnCanvas(canvas, () => runPdfRenderTask(priority, async () => {
    const { page, layout } = await resolvePageLayout(pdf, pageNum, scale);
    canvas.style.width = `${layout.cssWidth}px`;
    canvas.style.height = `${layout.cssHeight}px`;
    canvas.width = layout.pixelWidth;
    canvas.height = layout.pixelHeight;
    await renderPageToCanvasLike(page, layout, canvas, onTask);
  })));
}
