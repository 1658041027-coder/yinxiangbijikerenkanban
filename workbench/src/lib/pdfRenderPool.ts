/** 限制 PDF.js 并发渲染，避免多页同时绘制互相取消导致白屏 */
import { isPdfScrollRenderingPaused } from '@/lib/pdfScrollRenderGate';

/** 预览渲染：滚动时仅 1 路，静止时 2 路 */
const MAX_CONCURRENT = 2;
const MAX_CONCURRENT_SCROLL = 1;

type Waiter = { priority: number; resolve: () => void };

let active = 0;
const waiters: Waiter[] = [];

function pump() {
  waiters.sort((a, b) => b.priority - a.priority);
  const limit = isPdfScrollRenderingPaused() ? MAX_CONCURRENT_SCROLL : MAX_CONCURRENT;
  while (active < limit && waiters.length > 0) {
    const next = waiters.shift();
    if (!next) break;
    active += 1;
    next.resolve();
  }
}

function acquire(priority: number): Promise<void> {
  const limit = isPdfScrollRenderingPaused() ? MAX_CONCURRENT_SCROLL : MAX_CONCURRENT;
  if (active < limit) {
    active += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waiters.push({ priority, resolve });
    pump();
  });
}

function release() {
  active = Math.max(0, active - 1);
  pump();
}

export async function runPdfRenderTask<T>(priority: number, task: () => Promise<T>): Promise<T> {
  await acquire(priority);
  try {
    return await task();
  } finally {
    release();
  }
}
