import { useCallback, useEffect, useRef, useState } from 'react';
import { DatePicker } from '@/components/DatePicker';
import { useDialog } from '@/components/AppDialog';
import {
  defaultLedgerColumnWidth,
  LEDGER_COL_MAX_WIDTH,
  LEDGER_COL_MIN_WIDTH,
  loadLedgerColumnWidths,
  saveLedgerColumnWidth,
} from '@/lib/ledgerColumnWidths';

type LedgerColumn = { id: string; name: string; col_key: string; col_type?: string };
type LedgerRow = { id: string; data_json: string };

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

function ledgerColumnTitle(name: string) {
  const trimmed = name.trim();
  return trimmed || '（未命名列）';
}

function ledgerColumnMinWidth(name: string) {
  const trimmed = name.trim();
  return trimmed ? LEDGER_COL_MIN_WIDTH : 72;
}

type Props = {
  moduleId?: string | null;
  columns: LedgerColumn[];
  rows: LedgerRow[];
  emptyMessage: string;
  selectedIds: string[];
  onSelectedChange: (ids: string[]) => void;
  onSaveRow: (rowId: string, data: Record<string, string>) => Promise<void>;
  onDeleteRow: (rowId: string) => Promise<void>;
  confirmDelete?: (message: string) => Promise<boolean>;
  parseRow: (json: string) => Record<string, string>;
  /** 是否显示左侧 UI 自动序号列（隐患台账 Excel 已有「序号」列，默认不显示） */
  showIndexColumn?: boolean;
  /** 从看板跳转时高亮并滚动到该行 */
  highlightRowId?: string | null;
  /** 台账行数据后台加载中 */
  loadingRows?: boolean;
};

export function LedgerEditableTable({
  moduleId = null,
  columns,
  rows,
  emptyMessage,
  selectedIds,
  onSelectedChange,
  onSaveRow,
  onDeleteRow,
  confirmDelete,
  parseRow,
  showIndexColumn = true,
  highlightRowId = null,
  loadingRows = false,
}: Props) {
  const [editing, setEditing] = useState<{ rowId: string; colKey: string } | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const inputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLTableRowElement>>(new Map());
  const tableWrapRef = useRef<HTMLDivElement | null>(null);
  const colRefs = useRef<Map<string, HTMLTableColElement>>(new Map());
  const scrollLocksRef = useRef<ScrollLock[]>([]);
  const resizeRef = useRef<{
    colId: string;
    startX: number;
    startWidth: number;
    pendingWidth: number;
    resizerEl: HTMLElement | null;
    pointerId: number;
  } | null>(null);
  const resizeRafRef = useRef(0);
  const dialog = useDialog();

  const selectedSet = new Set(selectedIds);
  const visibleIds = rows.map((r) => r.id);
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedSet.has(id));
  const someVisibleSelected = visibleIds.some((id) => selectedSet.has(id));

  const columnIdsKey = columns.map((c) => c.id).join(',');

  useEffect(() => {
    if (!moduleId) {
      setColumnWidths({});
      return;
    }
    const saved = loadLedgerColumnWidths(moduleId);
    const next: Record<string, number> = {};
    for (const col of columns) {
      const w = saved[col.id] ?? defaultLedgerColumnWidth();
      next[col.id] = Math.min(LEDGER_COL_MAX_WIDTH, Math.max(ledgerColumnMinWidth(col.name), w));
    }
    setColumnWidths(next);
  }, [moduleId, columnIdsKey]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  useEffect(() => {
    if (!highlightRowId) return;
    const el = rowRefs.current.get(highlightRowId);
    if (!el) return;
    const timer = window.setTimeout(() => {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [highlightRowId, rows]);

  const getColWidth = useCallback(
    (colId: string) => {
      const col = columns.find((item) => item.id === colId);
      const minW = col ? ledgerColumnMinWidth(col.name) : LEDGER_COL_MIN_WIDTH;
      const w = columnWidths[colId] ?? defaultLedgerColumnWidth();
      return Math.min(LEDGER_COL_MAX_WIDTH, Math.max(minW, w));
    },
    [columnWidths, columns],
  );

  const applyColWidthDom = useCallback((colId: string, width: number) => {
    const col = colRefs.current.get(colId);
    if (col) col.style.width = `${width}px`;
  }, []);

  const startResize = (colId: string, clientX: number, resizerEl: HTMLElement, pointerId: number) => {
    const startWidth = getColWidth(colId);
    const anchor = tableWrapRef.current ?? resizerEl;
    scrollLocksRef.current = lockScrollAnchors(anchor);
    resizeRef.current = { colId, startX: clientX, startWidth, pendingWidth: startWidth, resizerEl, pointerId };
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
    applyColWidthDom(state.colId, width);
    restoreScrollAnchors(scrollLocksRef.current);
    try {
      if (state.resizerEl?.hasPointerCapture(state.pointerId)) {
        state.resizerEl.releasePointerCapture(state.pointerId);
      }
    } catch {
      /* pointer already released */
    }
    state.resizerEl?.classList.remove('is-resizing');
    resizeRef.current = null;
    scrollLocksRef.current = [];
    document.body.classList.remove('ledger-col-resizing');
    setColumnWidths((prev) => ({ ...prev, [state.colId]: width }));
    if (moduleId) saveLedgerColumnWidth(moduleId, state.colId, width);
  }, [moduleId, applyColWidthDom]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const state = resizeRef.current;
      if (!state) return;
      e.preventDefault();
      const col = columns.find((item) => item.id === state.colId);
      const minW = col ? ledgerColumnMinWidth(col.name) : LEDGER_COL_MIN_WIDTH;
      state.pendingWidth = Math.min(
        LEDGER_COL_MAX_WIDTH,
        Math.max(minW, state.startWidth + e.clientX - state.startX),
      );
      if (resizeRafRef.current) return;
      resizeRafRef.current = window.requestAnimationFrame(() => {
        resizeRafRef.current = 0;
        const current = resizeRef.current;
        if (!current) return;
        applyColWidthDom(current.colId, current.pendingWidth);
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
  }, [endResize, applyColWidthDom, columns]);

  const toggleRow = (rowId: string, checked: boolean) => {
    if (checked) {
      if (!selectedSet.has(rowId)) onSelectedChange([...selectedIds, rowId]);
      return;
    }
    onSelectedChange(selectedIds.filter((id) => id !== rowId));
  };

  const toggleAllVisible = () => {
    if (allVisibleSelected) {
      const visible = new Set(visibleIds);
      onSelectedChange(selectedIds.filter((id) => !visible.has(id)));
      return;
    }
    onSelectedChange([...new Set([...selectedIds, ...visibleIds])]);
  };

  const commitEdit = async (rowId: string, colKey: string, base: Record<string, string>, valueOverride?: string) => {
    if (saving) return;
    const nextValue = valueOverride ?? draft;
    setEditing(null);
    if (nextValue === String(base[colKey] ?? base[columns.find((c) => c.col_key === colKey)?.name || ''] ?? '')) {
      return;
    }
    setSaving(true);
    try {
      await onSaveRow(rowId, { ...base, [colKey]: nextValue });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (rowId: string) => {
    if (deletingId) return;
    const ok = confirmDelete
      ? await confirmDelete('确定删除该行数据？')
      : await dialog.confirm({
        title: '删除台账行',
        message: '确定删除该行数据？',
        confirmText: '删除',
        danger: true,
      });
    if (!ok) return;
    setDeletingId(rowId);
    try {
      await onDeleteRow(rowId);
      onSelectedChange(selectedIds.filter((id) => id !== rowId));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div ref={tableWrapRef} className={`table-wrap ledger-table-wrap ${loadingRows ? 'is-loading-rows' : ''}`}>
      <table className={`data-table ledger-data-table ${showIndexColumn ? '' : 'ledger-data-table--no-ui-index'}`}>
        <colgroup>
          <col className="ledger-col-check-col" />
          {showIndexColumn ? <col className="ledger-col-index-col" /> : null}
          {columns.map((c) => (
            <col
              key={c.id}
              ref={(el) => {
                if (el) colRefs.current.set(c.id, el);
                else colRefs.current.delete(c.id);
              }}
              style={{ width: getColWidth(c.id) }}
            />
          ))}
          <col className="ledger-col-actions-col" />
        </colgroup>
        <thead>
          <tr>
            <th className="ledger-col-check">
              <input
                type="checkbox"
                className="ledger-row-check"
                checked={allVisibleSelected}
                ref={(el) => {
                  if (el) el.indeterminate = !allVisibleSelected && someVisibleSelected;
                }}
                disabled={rows.length === 0}
                onChange={toggleAllVisible}
                title="全选当前列表"
              />
            </th>
            {showIndexColumn && <th className="ledger-col-index">序号</th>}
            {columns.map((c) => {
              const title = ledgerColumnTitle(c.name);
              const bindResize = (targetColId: string, el: HTMLElement, pointerId: number, clientX: number) => {
                el.setPointerCapture(pointerId);
                startResize(targetColId, clientX, el, pointerId);
              };
              return (
                <th
                  key={c.id}
                  className={`ledger-col-resizable ${!c.name.trim() ? 'ledger-col-unnamed' : ''}`}
                  title={`${title}（拖动右边缘调整列宽）`}
                >
                  <div className="ledger-th-inner">
                    <span className="ledger-th-label">{title}</span>
                    <span
                      className="ledger-col-resizer ledger-col-resizer-right"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={`调整「${title}」列宽`}
                      onPointerDown={(e) => {
                        if (e.button !== 0) return;
                        e.preventDefault();
                        e.stopPropagation();
                        bindResize(c.id, e.currentTarget, e.pointerId, e.clientX);
                      }}
                    />
                  </div>
                </th>
              );
            })}
            <th className="ledger-col-actions">操作</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length + (showIndexColumn ? 3 : 2)} className="empty">{emptyMessage}</td>
            </tr>
          ) : (
            rows.map((row, index) => {
              const data = parseRow(row.data_json);
              const checked = selectedSet.has(row.id);
              const highlighted = highlightRowId === row.id;
              return (
                <tr
                  key={row.id}
                  ref={(el) => {
                    if (el) rowRefs.current.set(row.id, el);
                    else rowRefs.current.delete(row.id);
                  }}
                  className={[checked && 'ledger-row-selected', highlighted && 'ledger-row-highlight'].filter(Boolean).join(' ') || undefined}
                >
                  <td className="ledger-col-check">
                    <input
                      type="checkbox"
                      className="ledger-row-check"
                      checked={checked}
                      onChange={(e) => toggleRow(row.id, e.target.checked)}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </td>
                  {showIndexColumn && <td className="ledger-col-index">{index + 1}</td>}
                  {columns.map((col, colIndex) => {
                    const value = data[col.col_key] ?? data[col.name] ?? '';
                    const isEditing = editing?.rowId === row.id && editing.colKey === col.col_key;
                    return (
                      <td
                        key={col.id}
                        className={[
                          'ledger-editable-cell',
                          colIndex === 0 ? 'ledger-editable-cell-first' : '',
                          isEditing ? 'is-editing' : '',
                        ].filter(Boolean).join(' ')}
                        onClick={() => {
                          if (saving || isEditing) return;
                          setEditing({ rowId: row.id, colKey: col.col_key });
                          setDraft(String(value));
                        }}
                        title={String(value || '点击编辑')}
                      >
                        {isEditing ? (
                          col.col_type === 'date' ? (
                            <DatePicker
                              className="ledger-inline-date"
                              placement="top"
                              value={draft}
                              onChange={(v) => {
                                setDraft(v);
                                void commitEdit(row.id, col.col_key, data, v);
                              }}
                              onClick={(e) => e.stopPropagation()}
                            />
                          ) : (
                            <input
                              ref={inputRef}
                              className="input ledger-inline-input"
                              value={draft}
                              onChange={(e) => setDraft(e.target.value)}
                              onBlur={() => commitEdit(row.id, col.col_key, data)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void commitEdit(row.id, col.col_key, data);
                                }
                                if (e.key === 'Escape') setEditing(null);
                              }}
                              onClick={(e) => e.stopPropagation()}
                            />
                          )
                        ) : (
                          <span className="ledger-cell-text">{value || <span className="ledger-cell-empty">—</span>}</span>
                        )}
                      </td>
                    );
                  })}
                  <td className="ledger-col-actions">
                    <button
                      type="button"
                      className="btn btn-danger btn-sm"
                      disabled={deletingId === row.id || saving}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDelete(row.id);
                      }}
                    >
                      {deletingId === row.id ? '删除中…' : '删除'}
                    </button>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
