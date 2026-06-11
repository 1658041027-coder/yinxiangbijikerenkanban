import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { DatePicker } from '@/components/DatePicker';
import { LedgerStatsResultTable } from '@/components/LedgerStatsResultTable';
import {
  activeDimensions,
  computeLedgerStats,
  dimensionHeaderLabels,
  downloadLedgerStatsWorkbook,
  loadLedgerStatsConfig,
  newStatDimensionId,
  saveLedgerStatsConfig,
  suggestLedgerStatsConfig,
  type LedgerStatsColumn,
  type LedgerStatsConfig,
  type LedgerStatDimension,
} from '@/lib/ledgerStats';

type Props = {
  open: boolean;
  onClose: () => void;
  moduleId: string;
  moduleName: string;
  projectName: string;
  columns: LedgerStatsColumn[];
  sourceRows: Array<{ data_json: string }>;
  totalRows: number;
  hasActiveFilters: boolean;
};

export function LedgerStatsModal({
  open,
  onClose,
  moduleId,
  moduleName,
  projectName,
  columns,
  sourceRows,
  totalRows,
  hasActiveFilters,
}: Props) {
  const [config, setConfig] = useState<LedgerStatsConfig>(() => loadLedgerStatsConfig(moduleId, columns, moduleName));

  useEffect(() => {
    if (!open) return;
    setConfig(loadLedgerStatsConfig(moduleId, columns, moduleName));
  }, [open, moduleId, moduleName, columns]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !moduleId) return;
    saveLedgerStatsConfig(moduleId, config);
  }, [open, moduleId, config]);

  const results = useMemo(
    () => (open ? computeLedgerStats(sourceRows, columns, config) : []),
    [open, sourceRows, columns, config],
  );

  const dimHeaders = dimensionHeaderLabels(config, columns);
  const measureLabel = config.measure === 'sum'
    ? (columns.find((c) => c.id === config.sumColumnId)?.name || '金额')
    : '份数或者金额';
  const totalMeasure = results.reduce((sum, r) => sum + r.value, 0);
  const activeDimCount = activeDimensions(config).length;

  const patch = (partial: Partial<LedgerStatsConfig>) => {
    setConfig((prev) => ({ ...prev, ...partial }));
  };

  const patchDimension = (dimId: string, partial: Partial<LedgerStatDimension>) => {
    setConfig((prev) => ({
      ...prev,
      dimensions: prev.dimensions.map((d) => (d.id === dimId ? { ...d, ...partial } : d)),
    }));
  };

  const addDimension = () => {
    const used = new Set(config.dimensions.map((d) => d.columnId));
    const nextCol = columns.find((c) => !used.has(c.id)) || columns[0];
    if (!nextCol) return;
    setConfig((prev) => ({
      ...prev,
      dimensions: [
        ...prev.dimensions,
        { id: newStatDimensionId(), columnId: nextCol.id, label: '' },
      ],
    }));
  };

  const removeDimension = (dimId: string) => {
    setConfig((prev) => ({
      ...prev,
      dimensions: prev.dimensions.filter((d) => d.id !== dimId),
    }));
  };

  const exportStats = () => {
    const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '_').trim() || '台账';
    downloadLedgerStatsWorkbook(
      results,
      config,
      columns,
      `${safe(projectName)}-${safe(moduleName)}-统计.xlsx`,
    );
  };

  if (!open || columns.length === 0) return null;

  return createPortal(
    <div
      className="modal-overlay ledger-stats-modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-card modal-card-wide modal-card-ledger-stats"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ledger-stats-modal-title"
      >
        <div className="modal-header modal-header-with-close">
          <span id="ledger-stats-modal-title">台账数据统计 · {moduleName}</span>
          <button type="button" className="modal-close-btn" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="modal-body ledger-stats-modal-body">
          <div className="ledger-stats-config-scroll">
            <p className="ledger-stats-hint">
              按您自定义的分组列汇总（类似 Excel 数据透视），可添加任意多个统计维度；日期范围与统计方式在下方设置。
              {hasActiveFilters
                ? ` 数据范围：当前筛选 ${sourceRows.length} 行（共 ${totalRows} 行）。`
                : ` 数据范围：全部 ${totalRows} 行。`}
            </p>

            <section className="ledger-stats-section">
            <div className="ledger-stats-section-head">
              <h3 className="ledger-stats-section-title">分组维度（可自定义）</h3>
              <button type="button" className="btn btn-sm" onClick={addDimension}>
                + 添加维度
              </button>
            </div>
            {config.dimensions.length === 0 ? (
              <p className="empty-hint">尚未添加分组维度，点击「添加维度」选择台账列；不添加则整表合并为一行统计。</p>
            ) : (
              <ul className="ledger-stats-dim-list">
                {config.dimensions.map((dim, index) => (
                  <li key={dim.id} className="ledger-stats-dim-row">
                    <span className="ledger-stats-dim-index">{index + 1}</span>
                    <input
                      className="input ledger-stats-dim-label"
                      placeholder="自定义列名（可选）"
                      value={dim.label}
                      onChange={(e) => patchDimension(dim.id, { label: e.target.value })}
                    />
                    <select
                      className="select ledger-stats-dim-select"
                      value={dim.columnId}
                      onChange={(e) => patchDimension(dim.id, { columnId: e.target.value })}
                    >
                      {columns.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      aria-label="移除此维度"
                      onClick={() => removeDimension(dim.id)}
                    >
                      删除
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="ledger-stats-section ledger-stats-form">
            <h3 className="ledger-stats-section-title">日期与汇总方式</h3>
            <div className="ledger-stats-form-grid">
              <label className="ledger-stats-field">
                <span>日期列</span>
                <select
                  className="select"
                  value={config.dateColumnId}
                  onChange={(e) => patch({ dateColumnId: e.target.value })}
                >
                  <option value="">（不限日期）</option>
                  {columns.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </label>
              <label className="ledger-stats-field">
                <span>开始时间</span>
                <DatePicker value={config.dateFrom} onChange={(value) => patch({ dateFrom: value })} placeholder="不限" />
              </label>
              <label className="ledger-stats-field">
                <span>截止时间</span>
                <DatePicker value={config.dateTo} onChange={(value) => patch({ dateTo: value })} placeholder="不限" />
              </label>
              <label className="ledger-stats-field">
                <span>统计方式</span>
                <select
                  className="select"
                  value={config.measure}
                  onChange={(e) => patch({ measure: e.target.value as 'count' | 'sum' })}
                >
                  <option value="count">计数（份数）</option>
                  <option value="sum">求和</option>
                </select>
              </label>
              {config.measure === 'sum' ? (
                <label className="ledger-stats-field">
                  <span>求和列</span>
                  <select
                    className="select"
                    value={config.sumColumnId}
                    onChange={(e) => patch({ sumColumnId: e.target.value })}
                  >
                    <option value="">请选择数值列</option>
                    {columns.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </label>
              ) : null}
            </div>
          </section>
          </div>

          <div className="ledger-stats-results">
            <div className="ledger-view-stats-summary">
            <span className="ledger-stat-chip ledger-stat-chip-accent">
              合计 <strong>{totalMeasure}</strong> {config.measure === 'count' ? '份' : ''}
            </span>
            <span className="ledger-stat-chip">
              分组 <strong>{results.length}</strong> 项 · <strong>{activeDimCount}</strong> 个维度
            </span>
            {(config.dateFrom || config.dateTo) ? (
              <span className="ledger-stat-chip">
                日期 {config.dateFrom || '…'} ~ {config.dateTo || '…'}
              </span>
            ) : null}
          </div>

          <LedgerStatsResultTable
            moduleId={moduleId}
            dimHeaders={dimHeaders}
            measureLabel={measureLabel}
            dateFrom={config.dateFrom}
            dateTo={config.dateTo}
            results={results}
            totalMeasure={totalMeasure}
          />
          </div>
        </div>

        <div className="modal-footer ledger-stats-modal-footer">
          <button
            type="button"
            className="btn"
            onClick={() => setConfig(suggestLedgerStatsConfig(columns, moduleName))}
          >
            恢复建议配置
          </button>
          <button type="button" className="btn" onClick={onClose}>关闭</button>
          <button type="button" className="btn btn-primary" disabled={results.length === 0} onClick={exportStats}>
            导出统计表
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
