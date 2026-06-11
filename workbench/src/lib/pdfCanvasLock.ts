import type { RenderTask } from 'pdfjs-dist';

const canvasChains = new WeakMap<HTMLCanvasElement, Promise<void>>();

/** 同一 canvas 串行渲染，避免 PDF.js “Cannot use the same canvas” */
export function runOnCanvas<T>(canvas: HTMLCanvasElement, fn: () => Promise<T>): Promise<T> {
  const prev = canvasChains.get(canvas) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  canvasChains.set(
    canvas,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

export async function cancelRenderTask(task: RenderTask | null) {
  if (!task) return;
  try {
    task.cancel();
    await task.promise.catch(() => undefined);
  } catch {
    /* ignore */
  }
}

export function waitCanvasRelease() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => resolve());
    });
  });
}
