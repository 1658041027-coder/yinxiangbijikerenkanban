/** 滚动期间只允许高优先级（可见页）渲染，后台任务排队到停手后 */

const SCROLL_VISIBLE_MIN_PRIORITY = 5200;

type DeferredTask = {
  priority: number;
  run: () => Promise<unknown>;
  resolve: (v: unknown) => void;
  reject: (e: unknown) => void;
};

let scrolling = false;
const deferred: DeferredTask[] = [];

export function setPdfScrollRenderingPaused(paused: boolean) {
  scrolling = paused;
  if (!paused) {
    void flushDeferredTasks();
  }
}

export function isPdfScrollRenderingPaused() {
  return scrolling;
}

/** 滚动停稳后再开始渲染未缓存页，避免滚动期间主线程卡顿 */
export function waitForPdfScrollIdle(maxWaitMs = 4000): Promise<void> {
  if (!scrolling) return Promise.resolve();
  return new Promise((resolve) => {
    const started = performance.now();
    const tick = () => {
      if (!scrolling || performance.now() - started >= maxWaitMs) {
        resolve();
        return;
      }
      window.requestAnimationFrame(tick);
    };
    tick();
  });
}

async function flushDeferredTasks() {
  if (scrolling || deferred.length === 0) return;
  deferred.sort((a, b) => b.priority - a.priority);
  while (!scrolling && deferred.length > 0) {
    const next = deferred.shift();
    if (!next) break;
    try {
      next.resolve(await next.run());
    } catch (err) {
      next.reject(err);
    }
    await new Promise<void>((r) => {
      window.requestIdleCallback?.(() => r(), { timeout: 80 })
        ?? window.setTimeout(r, 12);
    });
  }
}

export async function runWithScrollGate<T>(priority: number, task: () => Promise<T>): Promise<T> {
  if (scrolling && priority < SCROLL_VISIBLE_MIN_PRIORITY) {
    return new Promise<T>((resolve, reject) => {
      deferred.push({
        priority,
        run: task as () => Promise<unknown>,
        resolve: resolve as (v: unknown) => void,
        reject,
      });
    });
  }
  return task();
}

export const PDF_SCROLL_VISIBLE_MIN_PRIORITY = SCROLL_VISIBLE_MIN_PRIORITY;
