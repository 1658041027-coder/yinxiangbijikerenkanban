import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { normalizeKnowledgeExt, type KnowledgeItemRow } from '@/lib/knowledgeFilePreview';
import { KnowledgeFaithfulHtmlPreview } from '@/components/KnowledgeFaithfulHtmlPreview';
import { KnowledgePdfViewerLazy } from '@/components/KnowledgePdfViewerLazy';
import { KnowledgeWordViewer } from '@/components/KnowledgeWordViewer';

function OfficePdfFallbackPreview({ item }: { item: KnowledgeItemRow }) {
  const ext = normalizeKnowledgeExt(item);
  if (ext === '.docx' || ext === '.doc') {
    return (
      <div className="knowledge-faithful-preview knowledge-faithful-preview--word">
        <KnowledgeWordViewer item={item} />
      </div>
    );
  }
  if (ext === '.ppt' || ext === '.pptx') {
    return <KnowledgeFaithfulHtmlPreview item={item} disableOfficePdf fallbackHtml={item.content_html || ''} />;
  }
  return <KnowledgeFaithfulHtmlPreview item={item} disableOfficePdf />;
}

/**
 * 桌面版 Office 高保真预览：本机 Word/WPS 或 PowerPoint/WPS 导出 PDF，失败时回退 HTML 简版。
 */
export function KnowledgeOfficePdfViewer({ item }: { item: KnowledgeItemRow }) {
  const [phase, setPhase] = useState<'converting' | 'pdf' | 'fallback'>('converting');
  const [pdfPath, setPdfPath] = useState('');
  const [convertError, setConvertError] = useState('');

  useEffect(() => {
    let alive = true;
    const filePath = (item.file_path || '').trim();
    if (!filePath) {
      setConvertError('原文件路径缺失');
      setPhase('fallback');
      return undefined;
    }

    setPhase('converting');
    setPdfPath('');
    setConvertError('');

    void api().knowledge.exportOfficePdf(filePath).then((res) => {
      if (!alive) return;
      if (res.ok && res.pdfPath) {
        setPdfPath(res.pdfPath);
        setPhase('pdf');
        return;
      }
      setConvertError(res.error || '未能生成 PDF 预览');
      setPhase('fallback');
    });

    return () => {
      alive = false;
    };
  }, [item.id, item.file_path, item.updated_at]);

  if (phase === 'converting') {
    const ext = normalizeKnowledgeExt(item);
    const label = ext === '.doc' || ext === '.docx'
      ? '正在通过本机 Word/WPS 生成高保真 PDF 预览…'
      : '正在通过本机 PowerPoint/WPS 生成高保真 PDF 预览…';
    return (
      <div className="knowledge-office-pdf-viewer knowledge-office-pdf-viewer--loading">
        <p>{label}</p>
        <p className="knowledge-readonly-hint">首次打开可能需数十秒；生成后会缓存，再次打开更快</p>
      </div>
    );
  }

  if (phase === 'pdf' && pdfPath) {
    return (
      <div className="knowledge-faithful-preview knowledge-faithful-preview--office-pdf">
        <KnowledgePdfViewerLazy
          item={{ ...item, file_path: pdfPath }}
          hint="高保真预览 · 由本机 Office/WPS 导出 PDF（只读）"
        />
      </div>
    );
  }

  return (
    <div className="knowledge-office-pdf-viewer knowledge-office-pdf-viewer--fallback">
      {convertError ? (
        <p className="knowledge-office-pdf-fallback-hint">{convertError} 已切换简版预览。</p>
      ) : null}
      <OfficePdfFallbackPreview item={item} />
    </div>
  );
}
