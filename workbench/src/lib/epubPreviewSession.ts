/**
 * EPUB 预览会话：优先浏览器内解析（与 EPUB实现分析.md / epub-reader-python 同源逻辑），
 * Python 服务仅作备用。
 */
import { checkEpubPythonHealth, closeEpubPythonSession, loadEpubPythonChapter, openEpubPythonSession } from '@/lib/epubPythonClient';
import { openEpubNativeReader, type EpubNativeSession } from '@/lib/epubNativeReader';

export type EpubPreviewChapter = { index: number; label: string };

export type EpubPreviewSession = {
  engine: 'native' | 'python';
  meta: { title: string; creator: string };
  chapters: EpubPreviewChapter[];
  loadChapterHtml(index: number): Promise<string>;
  destroy(): void;
};

function wrapNative(session: EpubNativeSession): EpubPreviewSession {
  return {
    engine: 'native',
    meta: { title: session.meta.title, creator: session.meta.creator },
    chapters: session.chapters.map(({ index, label }) => ({ index, label })),
    loadChapterHtml: (index) => session.loadChapterHtml(index),
    destroy: () => session.destroy(),
  };
}

function wrapPython(py: Awaited<ReturnType<typeof openEpubPythonSession>>): EpubPreviewSession {
  const { sessionId } = py;
  return {
    engine: 'python',
    meta: { title: py.title, creator: py.creator },
    chapters: py.chapters,
    loadChapterHtml: async (index) => {
      const result = await loadEpubPythonChapter(sessionId, index);
      return result.html;
    },
    destroy: () => {
      void closeEpubPythonSession(sessionId);
    },
  };
}

export async function openEpubPreviewSession(file: File): Promise<EpubPreviewSession> {
  let nativeError: unknown;
  try {
    return wrapNative(await openEpubNativeReader(file));
  } catch (err) {
    nativeError = err;
    console.warn('[epub-preview] browser parser failed', err);
  }

  if (await checkEpubPythonHealth()) {
    try {
      return wrapPython(await openEpubPythonSession(file));
    } catch (err) {
      console.warn('[epub-preview] python parser failed', err);
      throw err instanceof Error ? err : new Error('EPUB 解析失败');
    }
  }

  const detail = nativeError instanceof Error ? nativeError.message : 'EPUB 解析失败';
  throw new Error(
    `${detail}。若使用开发模式，可执行 npm run dev:all 启动 Python 备用服务。`,
  );
}
