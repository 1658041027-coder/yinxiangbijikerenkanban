import { useEffect, useRef, useState, startTransition } from 'react';
import { buildFaithfulSrcdoc } from '@/lib/editorFilePreview';
import {
  buildFaithfulPreviewHtmlFromItem,
  getFileExt,
  isLegacyOfficeStubHtml,
  isWordKnowledgeItem,
  normalizeKnowledgeExt,
  shouldUseEpubNativeViewer,
  shouldUseMobiFaithfulPreview,
  type KnowledgeItemRow,
} from '@/lib/knowledgeFilePreview';
import {
  attachEbookPreviewNavigation,
  buildMobiQuickPreviewHtml,
  isEbookExt,
  isMobiQuickPreviewHtml,
} from '@/lib/ebookPreview';
import {
  getCachedEbookPreviewHtml,
  peekCachedEbookPreviewHtml,
  shouldCacheEbookFaithfulPreview,
} from '@/lib/ebookPreviewCache';
import { loadEbookFileForItem } from '@/lib/knowledgeFilePreview';
import { KnowledgeEpubViewer } from '@/components/KnowledgeEpubViewer';
import { KnowledgeOfficePdfViewer } from '@/components/KnowledgeOfficePdfViewer';
import { KnowledgeWordViewer } from '@/components/KnowledgeWordViewer';
import { shouldUseWebStyleEbookPreviewOnDesktop } from '@/lib/ebookDesktopPreview';
import { shouldUseOfficePdfPreview } from '@/lib/officePdfPreview';
import { highlightQueryInElement } from '@/lib/searchJumpHighlight';

type PreviewJump = {
  highlightQuery?: string;
  chapterIndex?: number;
};

function itemExt(item: KnowledgeItemRow) {
  return (item.file_ext || getFileExt(item.title || '')).toLowerCase();
}

function isEbookItem(item: KnowledgeItemRow) {
  return isEbookExt(itemExt(item));
}

export function KnowledgeFaithfulHtmlPreview({
  item,
  fallbackHtml = '',
  disableOfficePdf = false,
  webStyleEbook = false,
  jump,
}: {
  item: KnowledgeItemRow;
  fallbackHtml?: string;
  disableOfficePdf?: boolean;
  /** 桌面版电子书：与网页版相同，走内联 HTML 解析（EPUB/MOBI/AZW3） */
  webStyleEbook?: boolean;
  jump?: PreviewJump | null;
}) {
  const desktopWebEbook = webStyleEbook || shouldUseWebStyleEbookPreviewOnDesktop(item);
  if (!disableOfficePdf && shouldUseOfficePdfPreview(item)) {
    return <KnowledgeOfficePdfViewer item={item} />;
  }
  if (!desktopWebEbook && shouldUseEpubNativeViewer(item)) {
    return (
      <KnowledgeEpubViewer
        item={item}
        initialChapterIndex={jump?.chapterIndex}
        highlightQuery={jump?.highlightQuery}
      />
    );
  }
  if (isWordKnowledgeItem(item) && normalizeKnowledgeExt(item) === '.docx' && (item.file_path || '').trim()) {
    return (
      <div className="knowledge-faithful-preview knowledge-faithful-preview--word">
        <KnowledgeWordViewer item={item} highlightQuery={jump?.highlightQuery} />
      </div>
    );
  }
      if (shouldUseMobiFaithfulPreview(item) && !(item.file_path || '').trim()) {
    return (
      <div className="preview-box empty office-warning">
        原文件未保存到浏览器，请删除后重新导入 MOBI/AZW3 文件。
      </div>
    );
  }
  return <KnowledgeFaithfulHtmlPreviewInner item={item} fallbackHtml={fallbackHtml} webStyleEbook={desktopWebEbook} jump={jump} />;
}

function KnowledgeFaithfulHtmlPreviewInner({
  item,
  fallbackHtml = '',
  webStyleEbook = false,
  jump,
}: {
  item: KnowledgeItemRow;
  fallbackHtml?: string;
  webStyleEbook?: boolean;
  jump?: PreviewJump | null;
}) {
  const instantEbookHtml = shouldCacheEbookFaithfulPreview(item)
    ? peekCachedEbookPreviewHtml(item)
    : undefined;
  const instantOfficeHtml = (() => {
    const cached = (fallbackHtml || '').trim();
    if (!cached || isLegacyOfficeStubHtml(cached)) return '';
    const ext = itemExt(item);
    if (ext === '.ppt' || ext === '.pptx' || ext === '.docx') return cached;
    return '';
  })();
  const [inlineHtml, setInlineHtml] = useState(instantEbookHtml || '');
  const [srcdoc, setSrcdoc] = useState(instantOfficeHtml ? buildFaithfulSrcdoc(instantOfficeHtml) : '');
  const [loading, setLoading] = useState(!(instantEbookHtml || instantOfficeHtml));
  const [loadingPhase, setLoadingPhase] = useState<'idle' | 'quick' | 'full'>('idle');
  const [error, setError] = useState('');
  const ebookHostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    let parseGen = 0;
    const load = async () => {
      const gen = ++parseGen;
      setError('');
      const useMobiCache = shouldCacheEbookFaithfulPreview(item);
      let file: File | null = null;
      if (useMobiCache && (item.file_path || '').trim()) {
        try {
          file = await loadEbookFileForItem(item);
        } catch {
          file = null;
        }
      }
      const cached = useMobiCache && file
        ? (peekCachedEbookPreviewHtml(item, file.size)
          || await getCachedEbookPreviewHtml(item, file.size))
        : undefined;
      if (cached) {
        startTransition(() => setInlineHtml(cached));
        setLoading(false);
        setLoadingPhase('idle');
        return;
      }
      if (!peekCachedEbookPreviewHtml(item) && !instantOfficeHtml) {
        setLoading(true);
        setLoadingPhase('full');
        setInlineHtml('');
        setSrcdoc('');
      }
      try {
        if (shouldUseMobiFaithfulPreview(item) && file && !cached) {
          const quickHtml = await buildMobiQuickPreviewHtml(file);
          if (!alive || gen !== parseGen) return;
          if (quickHtml) {
            startTransition(() => setInlineHtml(quickHtml));
            setLoading(true);
            setLoadingPhase('full');
          }
        }
        const html = (await buildFaithfulPreviewHtmlFromItem(item, { webStyleEbook })) || fallbackHtml;
        if (!alive || gen !== parseGen) return;
        if (!html.trim()) {
          setError('未能生成预览内容');
          return;
        }
        if (isEbookItem(item) || html.includes('data-faithful-ebook')) {
          startTransition(() => setInlineHtml(html));
        } else {
          startTransition(() => setSrcdoc(buildFaithfulSrcdoc(html)));
        }
      } catch (err) {
        if (!alive || gen !== parseGen) return;
        const message = err instanceof Error ? err.message : '预览加载失败';
        setError(message);
        if (fallbackHtml.trim() && !isEbookItem(item)) {
          setSrcdoc(buildFaithfulSrcdoc(fallbackHtml));
        }
      } finally {
        if (alive && gen === parseGen) {
          setLoading(false);
          setLoadingPhase('idle');
        }
      }
    };
    void load();
    return () => {
      alive = false;
      parseGen += 1;
    };
  }, [item.id, item.file_path, item.title, item.file_ext, item.updated_at, fallbackHtml]);

  useEffect(() => {
    const host = ebookHostRef.current;
    if (!host || !inlineHtml) return undefined;
    const detachNav = attachEbookPreviewNavigation(host);
    if (jump?.highlightQuery?.trim()) {
      window.setTimeout(() => highlightQueryInElement(host, jump.highlightQuery || ''), 160);
    }
    return detachNav;
  }, [inlineHtml, jump?.highlightQuery]);

  if (loading && !inlineHtml && !srcdoc) {
    const ext = itemExt(item);
    const loadingLabel = ext === '.azw3' || ext === '.azw'
      ? '正在解析 AZW3（仅首次较慢）…'
      : shouldUseMobiFaithfulPreview(item)
        ? '正在解析 MOBI（仅首次较慢）…'
        : '正在加载预览…';
    return <div className="preview-box empty">{loadingLabel}</div>;
  }

  const showFullLoadingBanner = loading && loadingPhase === 'full' && inlineHtml && isMobiQuickPreviewHtml(inlineHtml);

  if (error && !inlineHtml && !srcdoc) {
    return <div className="preview-box empty office-warning">{error}</div>;
  }

  if (!inlineHtml && !srcdoc) {
    return <div className="preview-box empty">暂无可预览内容</div>;
  }

  if (inlineHtml) {
    return (
      <div className="knowledge-faithful-preview knowledge-faithful-preview--ebook">
        <p className="knowledge-readonly-hint">只读预览 · 按原文件格式展示</p>
        {showFullLoadingBanner ? (
          <p className="ebook-quick-banner office-warning">正在加载完整排版预览（含图片、目录跳转）…</p>
        ) : null}
        <div
          ref={ebookHostRef}
          className="knowledge-ebook-preview-host preview-box"
          dangerouslySetInnerHTML={{ __html: inlineHtml }}
        />
      </div>
    );
  }

  return (
    <div className="knowledge-faithful-preview">
      <p className="knowledge-readonly-hint">只读预览 · 按原文件格式展示</p>
      <iframe
        className="file-frame knowledge-faithful-iframe"
        title={item.title || '文件预览'}
        loading="lazy"
        srcDoc={srcdoc}
      />
    </div>
  );
}
