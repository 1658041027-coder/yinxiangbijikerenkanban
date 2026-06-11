import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import type { Sheet } from '@fortune-sheet/core';
import '@fortune-sheet/react/dist/index.css';
import { buildExcelHtmlFromFile, computeFortunePreviewLayout, xlsxToFortuneSheets } from '@/lib/excelFortune';
import { dataUrlToFile } from '@/lib/knowledgeFilePreview';
import { fortuneSheetMount, fortuneSheetUnmount } from '@/lib/fortuneCleanup';

const FortuneWorkbook = lazy(async () => {
  const mod = await import('@fortune-sheet/react');
  return { default: mod.Workbook };
});

export function EditorExcelPreview({
  dataUrl,
  fileName,
  fallbackHtml,
  variant = 'editor',
}: {
  dataUrl: string;
  fileName: string;
  fallbackHtml: string;
  variant?: 'editor' | 'knowledge';
}) {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [html, setHtml] = useState(fallbackHtml);
  const [useHtml, setUseHtml] = useState(false);

  useEffect(() => {
    fortuneSheetMount();
    let alive = true;
    const load = async () => {
      try {
        const file = await dataUrlToFile(dataUrl, fileName);
        const next = await xlsxToFortuneSheets(file);
        if (!alive) return;
        setSheets(next);
        setUseHtml(false);
      } catch {
        try {
          const file = await dataUrlToFile(dataUrl, fileName);
          const built = await buildExcelHtmlFromFile(file);
          if (alive) {
            setHtml(built || fallbackHtml);
            setUseHtml(true);
          }
        } catch {
          if (alive) {
            setHtml(fallbackHtml);
            setUseHtml(true);
          }
        }
      }
    };
    void load();
    return () => {
      alive = false;
      fortuneSheetUnmount();
    };
  }, [dataUrl, fileName, fallbackHtml]);

  const hooks = useMemo(
    () => ({
      beforeUpdateCell: () => false,
    }),
    [],
  );

  const layout = useMemo(() => (sheets ? computeFortunePreviewLayout(sheets) : null), [sheets]);
  const isKnowledge = variant === 'knowledge';

  if (useHtml) {
    return <div className="editor-file-html-preview office-preview excel-preview" dangerouslySetInnerHTML={{ __html: html }} />;
  }

  if (!sheets) {
    return <div className="editor-file-loading">表格加载中…</div>;
  }

  return (
    <div
      className={`editor-file-excel-preview${isKnowledge ? ' editor-file-excel-preview--knowledge' : ''}`}
      style={isKnowledge && layout ? { height: layout.height } : undefined}
    >
      <p className={isKnowledge ? 'knowledge-readonly-hint' : 'editor-file-readonly-hint'}>
        {isKnowledge ? '只读预览 · 按原文件格式展示' : '只读预览 · 附件内容不可在此编辑，需修改请下载后替换文件'}
      </p>
      <div className={isKnowledge ? 'knowledge-excel-workbook knowledge-excel-readonly' : undefined}>
        <Suspense fallback={<div className="editor-file-loading">表格加载中…</div>}>
          <FortuneWorkbook
            data={sheets}
            row={layout?.row}
            column={layout?.column}
            allowEdit={false}
            showToolbar={false}
            showFormulaBar={false}
            showSheetTabs
            hooks={hooks}
            lang="zh"
          />
        </Suspense>
      </div>
    </div>
  );
}
