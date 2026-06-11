import { useCallback, useEffect, useRef, useState } from 'react';
import { buildEpubNativeScrollHtml } from '@/lib/epubNativeReader';
import { openEpubPreviewSession, type EpubPreviewSession } from '@/lib/epubPreviewSession';
import {
  escapeHtml,
  getFileExt,
  type KnowledgeItemRow,
} from '@/lib/knowledgeFilePreview';
import { highlightQueryInElement } from '@/lib/searchJumpHighlight';

type ViewMode = 'loading' | 'reader' | 'error';
type EpubTheme = 'light' | 'sepia' | 'dark';

const THEMES: { id: EpubTheme; label: string }[] = [
  { id: 'light', label: '浅色' },
  { id: 'sepia', label: '柔和' },
  { id: 'dark', label: '深色' },
];

function chapterHasVisibleContent(html: string) {
  if (html.includes('epub-native-img')) return true;
  const plain = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return plain.length > 0;
}

/**
 * EPUB 阅读器 UI — 对齐 epub-reader-python：左侧目录 + 工具栏 + 正文/封面
 */
export function KnowledgeEpubViewer({
  item,
  initialChapterIndex,
  highlightQuery,
}: {
  item: KnowledgeItemRow;
  initialChapterIndex?: number;
  highlightQuery?: string;
}) {
  const sessionRef = useRef<EpubPreviewSession | null>(null);
  const loadedChapterRef = useRef<number | null>(null);
  const chapterListRef = useRef<HTMLDivElement>(null);
  const activeChapterRef = useRef<HTMLButtonElement>(null);
  const chapterBodyRef = useRef<HTMLDivElement>(null);
  const pendingChapterRef = useRef<number | undefined>(initialChapterIndex);
  pendingChapterRef.current = initialChapterIndex;

  const [mode, setMode] = useState<ViewMode>('loading');
  const [engine, setEngine] = useState<'native' | 'python'>('native');
  const [metaTitle, setMetaTitle] = useState('');
  const [metaAuthor, setMetaAuthor] = useState('');
  const [chapters, setChapters] = useState<{ index: number; label: string }[]>([]);
  const [chapterIndex, setChapterIndex] = useState(0);
  const [chapterHtml, setChapterHtml] = useState('');
  const [chapterLoading, setChapterLoading] = useState(false);
  const [scrollFallbackHtml, setScrollFallbackHtml] = useState('');
  const [errorHtml, setErrorHtml] = useState('');
  const [fontSize, setFontSize] = useState(15);
  const [theme, setTheme] = useState<EpubTheme>('light');
  const [statusText, setStatusText] = useState('准备就绪');

  const destroySession = useCallback(() => {
    sessionRef.current?.destroy();
    sessionRef.current = null;
  }, []);

  useEffect(() => {
    let alive = true;

    const run = async () => {
      setMode('loading');
      setChapterHtml('');
      setScrollFallbackHtml('');
      setChapters([]);
      loadedChapterRef.current = null;
      setStatusText('正在解析 EPUB…');
      destroySession();

      const path = (item.file_path || '').trim();
      if (!path) {
        setErrorHtml(
          `<div class="office-preview ebook-preview"><p class="office-warning">《${escapeHtml(item.title || '电子书')}》原文件未保存到浏览器，请<strong>删除后重新导入</strong> EPUB。</p></div>`,
        );
        setMode('error');
        setStatusText('原文件缺失');
        return;
      }

      try {
        const { loadEbookFileForItem } = await import('@/lib/knowledgeFilePreview');
        const file = await loadEbookFileForItem(item);
        if (!file.size) throw new Error('文件大小为 0');

        const session = await openEpubPreviewSession(file);
        if (!alive) {
          session.destroy();
          return;
        }

        sessionRef.current = session;
        setEngine(session.engine);
        setMetaTitle(session.meta.title);
        setMetaAuthor(session.meta.creator);
        setChapters(session.chapters);
        const startChapter = pendingChapterRef.current != null
          ? Math.min(Math.max(0, pendingChapterRef.current), Math.max(0, session.chapters.length - 1))
          : 0;
        setChapterIndex(startChapter);

        const firstHtml = await session.loadChapterHtml(startChapter);
        if (!alive) return;

        loadedChapterRef.current = startChapter;
        const firstLabel = session.chapters[startChapter]?.label || `第 ${startChapter + 1} 章`;
        if (chapterHasVisibleContent(firstHtml)) {
          setChapterHtml(firstHtml);
          setStatusText(firstLabel);
        } else {
          try {
            const scrollHtml = await buildEpubNativeScrollHtml(file, 48);
            if (!alive) return;
            if (chapterHasVisibleContent(scrollHtml)) {
              setScrollFallbackHtml(scrollHtml);
              setChapterHtml('');
              setStatusText('滚动预览模式');
            } else {
              setChapterHtml(
                `<p class="office-warning">章节已解析但正文为空，请尝试切换左侧其他章节。</p>`,
              );
              setStatusText('本章无可见内容');
            }
          } catch {
            setChapterHtml(
              `<p class="office-warning">章节已解析但正文为空，请尝试切换左侧其他章节。</p>`,
            );
            setStatusText('本章无可见内容');
          }
        }
        setMode('reader');
      } catch (err) {
        console.error('[epub-preview] open failed', err);
        if (!alive) return;
        const detail = err instanceof Error ? err.message : 'EPUB 无法打开';
        setErrorHtml(
          `<div class="office-preview ebook-preview"><p class="office-warning">《${escapeHtml(item.title || '电子书')}》${escapeHtml(detail)}</p><p class="office-warning">若文件在 WPS 能打开，请删除本条后重新导入。</p></div>`,
        );
        setMode('error');
        setStatusText('打开失败');
      }
    };

    void run();

    return () => {
      alive = false;
      destroySession();
    };
  }, [item.id, item.file_path, item.title, item.file_ext, destroySession]);

  useEffect(() => {
    const session = sessionRef.current;
    if (mode !== 'reader' || !session || scrollFallbackHtml) return;
    if (loadedChapterRef.current === chapterIndex) return;

    let alive = true;
    const targetIndex = chapterIndex;

    const loadChapter = async () => {
      setChapterLoading(true);
      try {
        const html = await session.loadChapterHtml(targetIndex);
        if (!alive) return;
        loadedChapterRef.current = targetIndex;
        const label = chapters[targetIndex]?.label || `第 ${targetIndex + 1} 章`;
        if (chapterHasVisibleContent(html)) {
          setChapterHtml(html);
        } else {
          setChapterHtml(
            `<p class="office-warning">本章无可见文字（可能为纯图片章节）。请切换其他章节。</p>`,
          );
        }
        setStatusText(label);
      } catch (err) {
        console.error('[epub-preview] chapter load failed', err);
        if (alive) {
          const detail = err instanceof Error ? err.message : '章节加载失败';
          setChapterHtml(`<p class="office-warning">${escapeHtml(detail)}</p>`);
          setStatusText('章节加载失败');
        }
      } finally {
        if (alive) setChapterLoading(false);
      }
    };

    void loadChapter();

    return () => {
      alive = false;
    };
  }, [chapterIndex, mode, scrollFallbackHtml, chapters]);

  useEffect(() => {
    activeChapterRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [chapterIndex, chapters.length]);

  useEffect(() => {
    if (!highlightQuery?.trim()) return;
    const host = chapterBodyRef.current;
    if (!host || chapterLoading) return;
    const timer = window.setTimeout(() => highlightQueryInElement(host, highlightQuery), 120);
    return () => window.clearTimeout(timer);
  }, [highlightQuery, chapterHtml, scrollFallbackHtml, chapterLoading]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (mode !== 'reader' || scrollFallbackHtml) return;
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setChapterIndex((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setChapterIndex((i) => Math.min(chapters.length - 1, i + 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, scrollFallbackHtml, chapters.length]);

  const goPrev = useCallback(() => setChapterIndex((i) => Math.max(0, i - 1)), []);
  const goNext = useCallback(
    () => setChapterIndex((i) => Math.min(chapters.length - 1, i + 1)),
    [chapters.length],
  );
  const decreaseFont = useCallback(() => setFontSize((s) => Math.max(10, s - 1)), []);
  const increaseFont = useCallback(() => setFontSize((s) => Math.min(24, s + 1)), []);

  const ext = (item.file_ext || getFileExt(item.title || '')).toLowerCase();
  const atStart = chapterIndex <= 0;
  const atEnd = chapterIndex >= chapters.length - 1;
  const total = chapters.length;
  const themeClass = `knowledge-epub-theme-${theme}`;

  if (mode === 'loading') {
    return (
      <div className="knowledge-faithful-preview knowledge-faithful-preview--epub">
        <div className="knowledge-epub-app knowledge-epub-app--loading">
          <div className="knowledge-epub-text-loading">正在解析 EPUB…</div>
        </div>
      </div>
    );
  }

  if (mode === 'error') {
    return (
      <div className="knowledge-faithful-preview knowledge-faithful-preview--epub">
        <div
          className="knowledge-ebook-preview-host preview-box"
          dangerouslySetInnerHTML={{ __html: errorHtml }}
        />
      </div>
    );
  }

  return (
    <div className={`knowledge-faithful-preview knowledge-faithful-preview--epub ${themeClass}`}>
      <div className="knowledge-epub-app">
        <header className="knowledge-epub-toolbar knowledge-epub-toolbar--full">
          <div className="knowledge-epub-toolbar-left">
            <button type="button" className="btn btn-sm" disabled={atStart || chapterLoading} onClick={goPrev}>
              上一章
            </button>
            <button type="button" className="btn btn-sm" disabled={atEnd || chapterLoading} onClick={goNext}>
              下一章
            </button>
            <span className="knowledge-epub-toolbar-divider" aria-hidden />
            <button type="button" className="btn btn-sm knowledge-epub-font-btn" onClick={decreaseFont} title="减小字号">
              A-
            </button>
            <button type="button" className="btn btn-sm knowledge-epub-font-btn" onClick={increaseFont} title="增大字号">
              A+
            </button>
            <label className="knowledge-epub-theme-select">
              <span className="knowledge-epub-theme-label">主题</span>
              <select
                className="input input-sm"
                value={theme}
                onChange={(e) => setTheme(e.target.value as EpubTheme)}
              >
                {THEMES.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="knowledge-epub-toolbar-right">
            <span className="knowledge-epub-engine-tag">
              EPUB{ext ? ` ${ext}` : ''}{engine === 'python' ? ' · Python' : ''}
            </span>
            {!scrollFallbackHtml && total > 0 ? (
              <span className="knowledge-epub-chapter-count">{chapterIndex + 1} / {total}</span>
            ) : null}
          </div>
        </header>

        <div className="knowledge-epub-pane">
          {!scrollFallbackHtml ? (
            <aside className="knowledge-epub-sidebar">
              <div className="knowledge-epub-sidebar-meta">
                <strong className="knowledge-epub-sidebar-title">{metaTitle || item.title}</strong>
                {metaAuthor ? <span className="knowledge-epub-sidebar-author">{metaAuthor}</span> : null}
              </div>
              <div className="knowledge-epub-chapter-list" ref={chapterListRef}>
                {chapters.map((ch) => {
                  const active = ch.index === chapterIndex;
                  return (
                    <button
                      key={ch.index}
                      type="button"
                      ref={active ? activeChapterRef : undefined}
                      className={`knowledge-epub-chapter-item${active ? ' active' : ''}`}
                      disabled={chapterLoading}
                      onClick={() => setChapterIndex(ch.index)}
                      title={ch.label}
                    >
                      {ch.label}
                    </button>
                  );
                })}
              </div>
            </aside>
          ) : null}

          <main className="knowledge-epub-main">
            {chapterLoading ? (
              <div className="knowledge-epub-text-loading knowledge-epub-text-loading--inline">正在加载章节…</div>
            ) : null}

            {scrollFallbackHtml ? (
              <div
                ref={chapterBodyRef}
                className="knowledge-epub-chapter-body knowledge-epub-chapter-body--scroll preview-box"
                style={{ ['--epub-font-size' as string]: `${fontSize}px` }}
                dangerouslySetInnerHTML={{ __html: scrollFallbackHtml }}
              />
            ) : (
              <div
                ref={chapterBodyRef}
                key={chapterIndex}
                className="knowledge-epub-chapter-body preview-box"
                style={{ ['--epub-font-size' as string]: `${fontSize}px` }}
                dangerouslySetInnerHTML={{
                  __html: chapterHtml || '<p class="office-warning">正在加载章节…</p>',
                }}
              />
            )}
          </main>
        </div>

        <footer className="knowledge-epub-status">
          {statusText}
          {item.title ? ` · ${item.title}` : ''}
        </footer>
      </div>
    </div>
  );
}
