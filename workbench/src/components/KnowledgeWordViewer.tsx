import { useEffect, useRef, useState } from 'react';
import { api, isDesktopRuntime } from '@/lib/api';
import { renderDocxIntoContainers, type DocxPreviewLayout } from '@/lib/docxPreview';
import { highlightQueryInElement } from '@/lib/searchJumpHighlight';
import { ipcFileBytesToUint8Array, loadKnowledgeItemFile, normalizeKnowledgeExt, type KnowledgeItemRow } from '@/lib/knowledgeFilePreview';
function layoutHint(mode: DocxPreviewLayout) {
  const base = mode === 'pages'
    ? '栏内预览 · 按页展示（转换后可能与 Word 略有差异）'
    : '栏内预览 · 流式排版（多图文档，避免重叠）';
  if (isDesktopRuntime()) {
    return `${base} · 原排版请点上方「用 Word 打开」`;
  }
  return base;
}

/**
 * Word (.docx) 只读预览 — docx-preview 按 Word 页宽/坐标渲染，保留并排图片等排版
 */
export function KnowledgeWordViewer({
  item,
  highlightQuery,
}: {
  item: KnowledgeItemRow;
  highlightQuery?: string;
}) {
  const styleRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [layoutMode, setLayoutMode] = useState<DocxPreviewLayout>('pages');

  useEffect(() => {
    let alive = true;
    const styleEl = styleRef.current;
    const bodyEl = bodyRef.current;
    if (!styleEl || !bodyEl) {
      setLoading(false);
      setError('预览容器未就绪，请刷新页面后重试');
      return undefined;
    }

    const run = async () => {
      setLoading(true);
      setError('');
      styleEl.replaceChildren();
      bodyEl.replaceChildren();

      try {
        const ext = normalizeKnowledgeExt(item);
        if (ext !== '.docx' && ext !== '.doc') {
          throw new Error('仅支持 Word 文档预览');
        }
        if (!(item.file_path || '').trim()) {
          throw new Error('原文件未找到，请删除后重新导入');
        }

        let buffer: ArrayBuffer;
        if (isDesktopRuntime()) {
          const res = await api().knowledge.readWordPreviewBytes(item.file_path || '');
          if (!res.ok || res.data == null) {
            throw new Error(res.error || 'Word 预览加载失败');
          }
          const bytes = ipcFileBytesToUint8Array(res.data);
          buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        } else if (ext === '.docx') {
          const file = await loadKnowledgeItemFile(item);
          buffer = await file.arrayBuffer();
        } else {
          throw new Error('旧版 .doc 请使用桌面便携版预览');
        }

        if (!alive) return;
        const mode = await renderDocxIntoContainers(buffer, bodyEl, styleEl);
        if (alive) setLayoutMode(mode);
        if (alive && highlightQuery?.trim()) {
          window.setTimeout(() => highlightQueryInElement(bodyEl, highlightQuery), 80);
        }
      } catch (err) {
        if (!alive) return;
        setError(err instanceof Error ? err.message : 'Word 预览加载失败');
      } finally {
        if (alive) setLoading(false);
      }
    };

    void run();
    return () => {
      alive = false;
      styleEl.replaceChildren();
      bodyEl.replaceChildren();
    };
  }, [item.id, item.file_path, item.title, item.file_ext, highlightQuery]);

  return (
    <div className="knowledge-word-viewer">
      <p className="knowledge-readonly-hint">{layoutHint(layoutMode)}</p>
      {loading ? (
        <div className="knowledge-word-viewer__loading">Word 排版预览加载中…</div>
      ) : null}
      {error ? (
        <div className="knowledge-word-viewer__error">
          <p>{error}</p>
          <p className="knowledge-word-error-hint">可尝试「替换文件」重新导入，或在 Word 中打开原文件查看。</p>
        </div>
      ) : null}
      <div ref={styleRef} className="knowledge-word-styles" aria-hidden="true" />
      <div
        ref={bodyRef}
        className="knowledge-word-body knowledge-word-body--pages"
        hidden={Boolean(error)}
        aria-busy={loading}
      />
    </div>
  );
}
