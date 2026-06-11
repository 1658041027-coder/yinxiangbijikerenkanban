import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  defaultStatsColumnWidth,
  loadStatsColumnWidths,
  saveStatsColumnWidth,
  STATS_COL_LAYOUT_MIN_WIDTH,
  STATS_COL_MAX_WIDTH,
  STATS_COL_MIN_WIDTH,
} from '@/lib/ledgerStatsColumnWidths';
import type { LedgerStatsResultRow } from '@/lib/ledgerStats';

type StatsTableCol = {
  key: string;
  label: string;
  align: 'left' | 'right';
};

type ScrollLock = { el: HTMLElement; top: number; left: number };

function lockScrollAnchors(anchor: HTMLElement): ScrollLock[] {
  const locks: ScrollLock[] = [];
  let node: HTMLElement | null = anchor;
  while (node) {
    const { overflowY, overflowX } = window.getComputedStyle(node);
    const scrollableY = /(auto|scroll|overlay)/.test(overflowY) && node.scrollHeight > node.clientHeight;
    const scrollableX = /(auto|scroll|overlay)/.test(overflowX) && node.scrollWidth > node.clientWidth;
    if (scrollableY || scrollableX) {
      locks.push({ el: node, top: node.scrollTop, left: node.scrollLeft });
    }
    node = node.parentElement;
  }
  return locks;
}

function restoreScrollAnchors(locks: ScrollLock[]) {
  for (const lock of locks) {
    if (lock.el.scrollTop !== lock.top) lock.el.scrollTop = lock.top;
    if (lock.el.scrollLeft !== lock.left) lock.el.scrollLeft = lock.left;
  }
}

function buildStatsTableCols(dimHeaders: string[], measureLabel: string): StatsTableCol[] {
  const dims: StatsTableCol[] = dimHeaders.length
    ? dimHeaders.map((label, index) => ({ key: `dim-${index}`, label, align: 'left' as const }))
    : [{ key: 'dim-all', label: '全部', align: 'left' as const }];
  return [
    ...dims,
    { key: 'date-from', label: '筛选开始时间', align: 'left' },
    { key: 'date-to', label: '筛选截止时间', align: 'left' },
    { key: 'measure', label: measureLabel, align: 'right' },
  ];
}

type Props = {
  moduleId: string;
  dimHeaders: string[];
  measureLabel: string;
  dateFrom: string;
  dateTo: string;
  results: LedgerStatsResultRow[];
  totalMeasure: number;
};

export function LedgerStatsResultTable({
  moduleId,
  dimHeaders,
  measureLabel,
  dateFrom,
  dateTo,
  results,
  totalMeasure,
}: Props) {
  const cols = useMemo(
    () => buildStatsTableCols(dimHeaders, measureLabel),
    [dimHeaders, measureLabel],
  );
  const colKeysKey = cols.map((c) => c.key).join(',');

  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [scrollMetrics, setScrollMetrics] = useState({ clientWidth: 0, scrollWidth: 0, scrollLeft: 0 });
  const tableWrapRef = useRef<HTMLDivElement | null>(null);
  const tableInnerRef = useRef<HTMLDivElement | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);
  const hTrackRef = useRef<HTMLDivElement | null>(null);
  const syncingScrollRef = useRef(false);
  const colRefs = useRef<Map<string, HTMLTableColElement>>(new Map());
  const scrollLocksRef = useRef<ScrollLock[]>([]);
  const resizeRef = useRef<{
    colKey: string;
    startX: number;
    startWidth: number;
    pendingWidth: number;
    resizerEl: HTMLElement | null;
    pointerId: number;
  } | null>(null);
  const resizeRafRef = useRef(0);

  useEffect(() => {
    const saved = loadStatsColumnWidths(moduleId);
    const next: Record<string, number> = {};
    for (const col of cols) {
      const w = saved[col.key] ?? defaultStatsColumnWidth(col.label);
      next[col.key] = Math.min(
        STATS_COL_MAX_WIDTH,
        Math.max(STATS_COL_LAYOUT_MIN_WIDTH, w),
      );
    }
    setColumnWidths(next);
  }, [moduleId, colKeysKey, cols]);

  const getColWidth = useCallback(
    (colKey: string, label: string) => {
      const w = columnWidths[colKey] ?? defaultStatsColumnWidth(label);
      return Math.min(STATS_COL_MAX_WIDTH, Math.max(STATS_COL_MIN_WIDTH, w));
    },
    [columnWidths],
  );

  const applyColWidthDom = useCallback((colKey: string, width: number) => {
    const col = colRefs.current.get(colKey);
    if (col) {
      col.style.width = `${width}px`;
      col.style.minWidth = `${width}px`;
    }
  }, []);

  const startResize = (colKey: string, clientX: number, resizerEl: HTMLElement, pointerId: number) => {
    const col = cols.find((c) => c.key === colKey);
    const startWidth = getColWidth(colKey, col?.label || '');
    const anchor = tableWrapRef.current ?? resizerEl;
    scrollLocksRef.current = lockScrollAnchors(anchor);
    resizeRef.current = { colKey, startX: clientX, startWidth, pendingWidth: startWidth, resizerEl, pointerId };
    resizerEl.classList.add('is-resizing');
    document.body.classList.add('ledger-col-resizing');
  };

  const endResize = useCallback(() => {
    const state = resizeRef.current;
    if (!state) return;
    if (resizeRafRef.current) {
      window.cancelAnimationFrame(resizeRafRef.current);
      resizeRafRef.current = 0;
    }
    const width = state.pendingWidth;
    applyColWidthDom(state.colKey, width);
    restoreScrollAnchors(scrollLocksRef.current);
    try {
      if (state.resizerEl?.hasPointerCapture(state.pointerId)) {
        state.resizerEl.releasePointerCapture(state.pointerId);
      }
    } catch {
      /* ignore */
    }
    state.resizerEl?.classList.remove('is-resizing');
    resizeRef.current = null;
    scrollLocksRef.current = [];
    document.body.classList.remove('ledger-col-resizing');
    setColumnWidths((prev) => ({ ...prev, [state.colKey]: width }));
    saveStatsColumnWidth(moduleId, state.colKey, width);
  }, [moduleId, applyColWidthDom]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const state = resizeRef.current;
      if (!state) return;
      e.preventDefault();
      state.pendingWidth = Math.min(
        STATS_COL_MAX_WIDTH,
        Math.max(STATS_COL_MIN_WIDTH, state.startWidth + e.clientX - state.startX),
      );
      if (resizeRafRef.current) return;
      resizeRafRef.current = window.requestAnimationFrame(() => {
        resizeRafRef.current = 0;
        const current = resizeRef.current;
        if (!current) return;
        applyColWidthDom(current.colKey, current.pendingWidth);
        restoreScrollAnchors(scrollLocksRef.current);
      });
    };
    const onUp = (e: PointerEvent) => {
      if (!resizeRef.current) return;
      e.preventDefault();
      endResize();
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (resizeRafRef.current) window.cancelAnimationFrame(resizeRafRef.current);
      document.body.classList.remove('ledger-col-resizing');
    };
  }, [endResize, applyColWidthDom]);

  const rangeFrom = dateFrom || '不限';
  const rangeTo = dateTo || '不限';

  const minTableWidth = cols.reduce(
    (sum, col) => sum + getColWidth(col.key, col.label),
    0,
  );

  const maxScroll = Math.max(0, scrollMetrics.scrollWidth - scrollMetrics.clientWidth);
  const canScroll = maxScroll > 1;

  const applyScrollLeft = useCallback((next: number) => {
    const clamped = Math.max(0, Math.min(maxScroll, next));
    if (tableInnerRef.current) {
      tableInnerRef.current.style.transform = clamped > 0 ? `translateX(-${clamped}px)` : '';
    }
    const track = hTrackRef.current;
    if (track && track.scrollLeft !== clamped) {
      syncingScrollRef.current = true;
      track.scrollLeft = clamped;
      syncingScrollRef.current = false;
    }
    setScrollMetrics((prev) => ({ ...prev, scrollLeft: clamped }));
  }, [maxScroll]);

  useLayoutEffect(() => {
    const wrap = tableWrapRef.current;
    const table = tableRef.current;
    const track = hTrackRef.current;
    if (!wrap || !table) return;

    const measure = () => {
      const clientWidth = wrap.clientWidth;
      const contentWidth = Math.max(table.scrollWidth, table.offsetWidth, minTableWidth);
      const maxLeft = Math.max(0, contentWidth - clientWidth);
      const rawLeft = track?.scrollLeft ?? 0;
      const scrollLeft = Math.min(rawLeft, maxLeft);
      if (track && track.scrollLeft !== scrollLeft) {
        syncingScrollRef.current = true;
        track.scrollLeft = scrollLeft;
        syncingScrollRef.current = false;
      }
      if (tableInnerRef.current) {
        tableInnerRef.current.style.width = `${contentWidth}px`;
        tableInnerRef.current.style.minWidth = `${contentWidth}px`;
        tableInnerRef.current.style.transform = scrollLeft > 0 ? `translateX(-${scrollLeft}px)` : '';
      }
      setScrollMetrics({ clientWidth, scrollWidth: contentWidth, scrollLeft });
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(wrap);
    ro.observe(table);
    return () => ro.disconnect();
  }, [minTableWidth, results.length, colKeysKey, columnWidths]);

  useEffect(() => {
    const wrap = tableWrapRef.current;
    if (!wrap) return;
    const onWheel = (e: WheelEvent) => {
      if (!canScroll) return;
      const horizontalDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (e.shiftKey ? e.deltaY : 0);
      if (!horizontalDelta) return;
      e.preventDefault();
      applyScrollLeft(scrollMetrics.scrollLeft + horizontalDelta);
    };
    wrap.addEventListener('wheel', onWheel, { passive: false });
    return () => wrap.removeEventListener('wheel', onWheel);
  }, [canScroll, applyScrollLeft, scrollMetrics.scrollLeft]);

  const onHTrackScroll = useCallback(() => {
    if (syncingScrollRef.current) return;
    const track = hTrackRef.current;
    if (!track) return;
    const left = track.scrollLeft;
    if (tableInnerRef.current) {
      tableInnerRef.current.style.transform = left > 0 ? `translateX(-${left}px)` : '';
    }
    setScrollMetrics((prev) => ({ ...prev, scrollLeft: left }));
  }, []);

  return (
    <div className="ledger-stats-table-block">
      <div className="ledger-stats-table-shell">
        <div
          ref={tableWrapRef}
          className="ledger-stats-table-wrap"
          title="可拖动列边缘调整宽度；底部滚动条或 Shift+滚轮可左右浏览"
        >
          <div ref={tableInnerRef} className="ledger-stats-table-scroll-inner">
            <table ref={tableRef} className="ledger-stats-table">
              <colgroup>
                {cols.map((col) => {
                  const width = getColWidth(col.key, col.label);
                  return (
                    <col
                      key={col.key}
                      ref={(el) => {
                        if (el) colRefs.current.set(col.key, el);
                        else colRefs.current.delete(col.key);
                      }}
                      style={{ width, minWidth: width }}
                    />
                  );
                })}
              </colgroup>
              <thead>
                <tr>
                  {cols.map((col) => (
                    <th
                      key={col.key}
                      className={`ledger-stats-col-resizable ${col.align === 'right' ? 'ledger-stats-col-right' : ''}`}
                      title={`${col.label}（拖动右边缘调整列宽）`}
                    >
                      <div className="ledger-th-inner">
                        <span className="ledger-th-label">{col.label}</span>
                        <span
                          className="ledger-col-resizer ledger-col-resizer-right"
                          role="separator"
                          aria-orientation="vertical"
                          aria-label={`调整「${col.label}」列宽`}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            e.preventDefault();
                            e.stopPropagation();
                            e.currentTarget.setPointerCapture(e.pointerId);
                            startResize(col.key, e.clientX, e.currentTarget, e.pointerId);
                          }}
                        />
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {results.length === 0 ? (
                  <tr>
                    <td colSpan={cols.length} className="empty">无符合条件的记录</td>
                  </tr>
                ) : (
                  results.map((row, index) => (
                    <tr key={`${row.cells.join('|')}-${index}`}>
                      {row.cells.map((cell, ci) => (
                        <td key={ci} title={cell}>{cell}</td>
                      ))}
                      <td>{rangeFrom}</td>
                      <td>{rangeTo}</td>
                      <td className="ledger-stats-value">{row.value}</td>
                    </tr>
                  ))
                )}
              </tbody>
              {results.length > 0 ? (
                <tfoot>
                  <tr>
                    {cols.map((col, index) => (
                      <td
                        key={col.key}
                        className={col.key === 'measure' ? 'ledger-stats-value' : 'ledger-stats-foot-label'}
                      >
                        {index === 0 ? '合计' : col.key === 'measure' ? totalMeasure : ''}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </div>
      </div>
      <div
        ref={hTrackRef}
        className={`ledger-stats-hscroll-track${canScroll ? '' : ' is-idle'}`}
        onScroll={onHTrackScroll}
        aria-label="表格横向滚动"
        title={canScroll ? '左右拖动浏览全部列' : '当前列宽未超出视区'}
      >
        <div
          className="ledger-stats-hscroll-spacer"
          style={{ width: Math.max(scrollMetrics.scrollWidth, scrollMetrics.clientWidth) }}
        />
      </div>
    </div>
  );
}
