import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { Hooks } from '@fortune-sheet/core';
import '@fortune-sheet/react/dist/index.css';
import type { Sheet } from '@fortune-sheet/core';
import {
  buildExcelHtmlFromFile,
  cloneFortuneSheets,
  computeFortuneSheetViewport,
  fortuneSheetsHaveCells,
  trimFortuneSheetsToContent,
  xlsxToFortuneSheets,
} from '@/lib/excelFortune';
import { loadKnowledgeItemFile, type KnowledgeItemRow } from '@/lib/knowledgeFilePreview';
import { fortuneSheetMount, fortuneSheetUnmount } from '@/lib/fortuneCleanup';
import { highlightQueryInElement } from '@/lib/searchJumpHighlight';
import type { WorkbookInstance } from '@fortune-sheet/react';

const FortuneWorkbook = lazy(async () => {
  const mod = await import('@fortune-sheet/react');
  return { default: mod.Workbook };
});

type ItemRow = KnowledgeItemRow;

async function loadItemAsFile(item: ItemRow) {
  return loadKnowledgeItemFile(item);
}

class WorkbookErrorBoundary extends Component<
  { children: React.ReactNode; onError: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error) {
    console.error('[excel-viewer]', error);
    this.props.onError();
  }

  render() {
    if (this.state.hasError) {
      return <div className="knowledge-excel-loading">表格组件加载失败，请点「取消」后重新打开</div>;
    }
    return this.props.children;
  }
}

export function KnowledgeExcelViewer({
  item,
  readOnly = true,
  seedSheets,
  onSheetsChange,
  sheetsRef,
  onLoadError,
  focusCell,
  highlightQuery,
}: {
  item: ItemRow;
  readOnly?: boolean;
  /** 编辑模式挂载时传入只读阶段已解析的表格，避免重复读文件 */
  seedSheets?: Sheet[] | null;
  onSheetsChange?: (sheets: Sheet[]) => void;
  sheetsRef?: MutableRefObject<Sheet[] | null>;
  onLoadError?: () => void;
  focusCell?: { sheetName?: string; row: number; col: number };
  highlightQuery?: string;
}) {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [htmlFallback, setHtmlFallback] = useState('');
  const [loading, setLoading] = useState(true);
  const [useHtml, setUseHtml] = useState(false);
  const [layoutTick, setLayoutTick] = useState(0);
  const workbookWrapRef = useRef<HTMLDivElement>(null);
  const htmlFallbackRef = useRef<HTMLDivElement>(null);
  const workbookRef = useRef<WorkbookInstance | null>(null);
  const initialSeedRef = useRef(seedSheets);

  useEffect(() => {
    fortuneSheetMount();
    let alive = true;

    const loadHtmlFallback = async (file: File) => {
      try {
        const html = await buildExcelHtmlFromFile(file);
        if (alive) {
          setHtmlFallback(html);
          setUseHtml(true);
        }
      } catch (err) {
        console.error('[excel-viewer] html fallback failed', err);
        if (alive) onLoadError?.();
      }
    };

    const applySheets = (next: Sheet[]) => {
      const cloned = cloneFortuneSheets(next);
      if (sheetsRef) sheetsRef.current = cloned;
      setSheets(readOnly ? trimFortuneSheetsToContent(cloned) : cloned);
    };

    const load = async () => {
      setLoading(true);
      setUseHtml(false);
      setHtmlFallback('');
      setSheets(null);

      const seed = initialSeedRef.current;
      if (seed?.length) {
        if (!alive) return;
        applySheets(seed);
        setLoading(false);
        return;
      }

      const cached = sheetsRef?.current;
      if (cached?.length) {
        if (!alive) return;
        applySheets(cached);
        setLoading(false);
        return;
      }

      try {
        const file = await loadItemAsFile(item);
        const next = await xlsxToFortuneSheets(file);
        if (!alive) return;
        if (!fortuneSheetsHaveCells(next)) {
          await loadHtmlFallback(file);
          return;
        }
        applySheets(next);
      } catch (err) {
        console.error('[excel-viewer] load failed', err);
        if (!alive) return;
        if (!readOnly) {
          onLoadError?.();
          return;
        }
        try {
          const file = await loadItemAsFile(item);
          await loadHtmlFallback(file);
        } catch {
          onLoadError?.();
        }
      } finally {
        if (alive) setLoading(false);
      }
    };

    void load();
    return () => {
      alive = false;
      fortuneSheetUnmount();
    };
  }, [item.id, item.file_path, item.title, readOnly, onLoadError, sheetsRef]);

  /** Fortune Sheet 要求 hooks 始终为对象，传 undefined 会在 Canvas.drawMain 崩溃 */
  const workbookHooks = useMemo<Hooks>(
    () => (readOnly ? { beforeUpdateCell: () => false } : {}),
    [readOnly],
  );

  useEffect(() => {
    const onResize = () => setLayoutTick((n) => n + 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const sheetLayout = useMemo(
    () => computeFortuneSheetViewport(sheets || []),
    [sheets, layoutTick],
  );

  const workbookGrid = useMemo(() => {
    if (!sheets?.length) return { row: sheetLayout.row, column: sheetLayout.column };
    const row = Math.min(
      Math.max(...sheets.map((s) => Number(s.row) || 0), sheetLayout.row),
      readOnly ? 80 : 200,
    );
    const column = Math.min(
      Math.max(...sheets.map((s) => Number(s.column) || 0), sheetLayout.column),
      readOnly ? 28 : 60,
    );
    return { row: Math.max(row, 12), column: Math.max(column, 8) };
  }, [sheets, readOnly, sheetLayout.row, sheetLayout.column]);

  useEffect(() => {
    if (!sheets?.length || useHtml) return undefined;
    const el = workbookWrapRef.current;
    if (!el) return undefined;
    const refresh = () => window.dispatchEvent(new Event('resize'));
    const ro = new ResizeObserver(() => {
      requestAnimationFrame(refresh);
    });
    ro.observe(el);
    requestAnimationFrame(refresh);
    const t1 = window.setTimeout(refresh, 80);
    const t2 = window.setTimeout(refresh, 320);
    const t3 = window.setTimeout(refresh, 600);
    return () => {
      ro.disconnect();
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
    };
  }, [sheets, useHtml, readOnly]);

  useEffect(() => {
    if (!readOnly || !sheets?.length || useHtml) return undefined;
    const resetScroll = () => {
      const root = workbookWrapRef.current;
      if (!root) return;
      root.querySelectorAll('.luckysheet-cell-main').forEach((el) => {
        el.scrollTop = 0;
        el.scrollLeft = 0;
      });
      root.querySelectorAll('.luckysheet-scrollbar-y').forEach((el) => {
        if (el instanceof HTMLElement) el.scrollTop = 0;
      });
    };
    resetScroll();
    const t1 = window.setTimeout(resetScroll, 120);
    const t2 = window.setTimeout(resetScroll, 400);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [sheets, readOnly, useHtml, item.id]);

  useEffect(() => {
    if (!focusCell || useHtml || !sheets?.length || loading) return;
    const api = workbookRef.current;
    if (!api) return;
    const sheetIndex = focusCell.sheetName
      ? sheets.findIndex((s) => s.name === focusCell.sheetName)
      : 0;
    const index = sheetIndex >= 0 ? sheetIndex : 0;
    const row = focusCell.row;
    const col = focusCell.col;
    const timer = window.setTimeout(() => {
      try {
        api.setSelection([{ row: [row, row], column: [col, col] }], { index });
      } catch (err) {
        console.warn('[excel-viewer] focus cell failed', err);
      }
    }, 280);
    return () => window.clearTimeout(timer);
  }, [focusCell, useHtml, sheets, loading, item.id]);

  useEffect(() => {
    if (!highlightQuery?.trim() || !useHtml) return;
    const root = htmlFallbackRef.current;
    if (!root) return;
    const timer = window.setTimeout(() => highlightQueryInElement(root, highlightQuery), 120);
    return () => window.clearTimeout(timer);
  }, [highlightQuery, useHtml, htmlFallback, item.id]);

  const handleWorkbookError = async () => {
    if (!readOnly) {
      onLoadError?.();
      return;
    }
    if (useHtml) {
      onLoadError?.();
      return;
    }
    try {
      const file = await loadItemAsFile(item);
      const html = await buildExcelHtmlFromFile(file);
      setHtmlFallback(html);
      setUseHtml(true);
    } catch {
      onLoadError?.();
    }
  };

  if (loading) {
    return <div className="knowledge-excel-loading">正在加载 Excel 表格…</div>;
  }

  if (useHtml) {
    if (!htmlFallback.trim()) {
      return null;
    }
    if (!readOnly) {
      return (
        <div className="knowledge-excel-viewer knowledge-excel-edit-failed">
          <p className="knowledge-modal-tip">无法加载可编辑表格，请关闭后重新打开该文件，或使用「替换文件」重新导入。</p>
        </div>
      );
    }
    return (
      <div className="knowledge-excel-viewer knowledge-excel-html-fallback">
        <p className="knowledge-readonly-hint">只读预览 · 按原文件格式展示</p>
        <div
          ref={htmlFallbackRef}
          className="preview-box"
          dangerouslySetInnerHTML={{ __html: htmlFallback }}
        />
      </div>
    );
  }

  if (!sheets?.length) {
    return <div className="knowledge-excel-loading">正在加载表格数据…</div>;
  }

  return (
    <WorkbookErrorBoundary onError={() => { void handleWorkbookError(); }}>
      <div
        className={`knowledge-excel-viewer${readOnly ? ' knowledge-excel-readonly' : ' knowledge-excel-editing'}`}
      >
        {readOnly ? (
          <p className="knowledge-readonly-hint">只读预览 · 点击「编辑」可在表格中修改单元格内容</p>
        ) : null}
        <div
          ref={workbookWrapRef}
          className={`knowledge-excel-workbook${readOnly ? ' knowledge-excel-readonly' : ' knowledge-excel-editing'}`}
        >
          <Suspense fallback={<div className="knowledge-excel-loading">正在初始化表格组件…</div>}>
            <FortuneWorkbook
              ref={workbookRef}
              key={item.id}
              data={sheets}
              row={workbookGrid.row}
              column={workbookGrid.column}
              onChange={
                readOnly
                  ? undefined
                  : (data) => {
                      if (sheetsRef) sheetsRef.current = data;
                      onSheetsChange?.(data);
                    }
              }
              allowEdit={!readOnly}
              showToolbar={false}
              showFormulaBar={false}
              showSheetTabs
              hooks={workbookHooks}
              lang="zh"
            />
          </Suspense>
        </div>
      </div>
    </WorkbookErrorBoundary>
  );
}
