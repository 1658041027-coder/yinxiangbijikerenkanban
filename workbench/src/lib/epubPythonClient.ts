export type EpubPythonChapter = { index: number; label: string };

export type EpubPythonOpenResult = {
  sessionId: string;
  title: string;
  creator: string;
  chapters: EpubPythonChapter[];
};

const API_PREFIX =
  import.meta.env.DEV && typeof window !== 'undefined' && window.location.port === '5173'
    ? '/api/epub'
    : 'http://127.0.0.1:8765/api/epub';

async function parseError(res: Response, fallback: string) {
  try {
    const body = await res.json();
    if (typeof body.detail === 'string') return body.detail;
    if (Array.isArray(body.detail)) return body.detail.map((d: { msg?: string }) => d.msg || '').join('; ') || fallback;
  } catch {
    /* ignore */
  }
  return fallback;
}

export async function checkEpubPythonHealth(): Promise<boolean> {
  const ping = async () => {
    const res = await fetch(`${API_PREFIX}/health`, { signal: AbortSignal.timeout(2500) });
    if (!res.ok) return false;
    const body = await res.json();
    return body?.ok === true;
  };

  try {
    if (await ping()) return true;
  } catch {
    /* not running */
  }

  if (typeof window !== 'undefined' && window.workbench?.epub?.startService) {
    try {
      const started = await window.workbench.epub.startService();
      if (started && (await ping())) return true;
    } catch {
      /* ignore */
    }
  }

  return false;
}

export async function openEpubPythonSession(file: File): Promise<EpubPythonOpenResult> {
  const form = new FormData();
  form.append('file', file, file.name || 'book.epub');

  const res = await fetch(`${API_PREFIX}/open`, { method: 'POST', body: form });
  if (!res.ok) throw new Error(await parseError(res, 'Python EPUB 服务打开失败'));
  return res.json() as Promise<EpubPythonOpenResult>;
}

export async function loadEpubPythonChapter(sessionId: string, index: number) {
  const res = await fetch(`${API_PREFIX}/${encodeURIComponent(sessionId)}/chapters/${index}`);
  if (!res.ok) throw new Error(await parseError(res, '章节加载失败'));
  return res.json() as Promise<{ html: string; label: string; index: number }>;
}

export async function closeEpubPythonSession(sessionId: string) {
  await fetch(`${API_PREFIX}/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }).catch(() => undefined);
}
