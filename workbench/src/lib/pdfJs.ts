import { GlobalWorkerOptions, getDocument, type PDFDocumentLoadingTask, type PDFDocumentProxy } from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let workerReady = false;
let workerWarmPromise: Promise<void> | null = null;

function ensurePdfWorker() {
  if (workerReady) return;
  GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;
  workerReady = true;
}

/** 进入知识库后可预热 PDF Worker，减少首次打开等待 */
export function warmPdfWorker() {
  if (workerWarmPromise) return workerWarmPromise;
  workerWarmPromise = Promise.resolve().then(() => {
    ensurePdfWorker();
  });
  return workerWarmPromise;
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (v) => {
        window.clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        window.clearTimeout(timer);
        reject(e);
      },
    );
  });
}

async function loadTask(task: PDFDocumentLoadingTask, timeoutMs: number): Promise<PDFDocumentProxy> {
  await warmPdfWorker();
  return withTimeout(task.promise, timeoutMs, 'PDF 解析超时，请检查文件或稍后重试');
}

export function sniffPdfBytes(bytes: Uint8Array) {
  if (bytes.length < 5) return false;
  return bytes[0] === 0x25
    && bytes[1] === 0x50
    && bytes[2] === 0x44
    && bytes[3] === 0x46
    && bytes[4] === 0x2d;
}

export async function sniffPdfFromFile(file: File) {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  return sniffPdfBytes(head);
}

const PDF_LOAD_OPTS = {
  useSystemFonts: true,
  isEvalSupported: false,
} as const;

const LOAD_TIMEOUT_MS = 45_000;

export async function loadPdfDocument(data: Uint8Array): Promise<PDFDocumentProxy> {
  ensurePdfWorker();
  return loadTask(getDocument({ data, ...PDF_LOAD_OPTS }), LOAD_TIMEOUT_MS);
}

export async function loadPdfDocumentFromUrl(url: string): Promise<PDFDocumentProxy> {
  ensurePdfWorker();
  return loadTask(getDocument({ url, ...PDF_LOAD_OPTS }), LOAD_TIMEOUT_MS);
}

export function isPdfRenderCancelled(err: unknown) {
  if (!err || typeof err !== 'object') return false;
  const name = String((err as { name?: string }).name || '');
  return name === 'RenderingCancelledException' || name === 'AbortException';
}

export function pdfLoadErrorMessage(err: unknown) {
  if (!(err instanceof Error)) return '无法打开 PDF 文件';
  const msg = err.message || '';
  if (/password/i.test(msg)) return '该 PDF 已加密，请输入密码后查看（当前版本暂不支持密码输入，请下载后用本地阅读器打开）';
  if (/Invalid PDF structure/i.test(msg)) return 'PDF 文件结构损坏或格式不受支持';
  if (/解析超时/i.test(msg)) return msg;
  if (/fetch failed/i.test(msg) || /Failed to fetch/i.test(msg)) {
    return '无法读取 PDF 原文件（桌面版请确认文件已通过「导入文件」写入本地）';
  }
  if (/worker/i.test(msg) || /Loading module/i.test(msg)) {
    return 'PDF 渲染引擎加载失败，请刷新页面后重试';
  }
  if (/missing file|未找到/i.test(msg)) return '找不到 PDF 原文件，请重新导入或替换文件';
  return msg || '无法打开 PDF 文件';
}
