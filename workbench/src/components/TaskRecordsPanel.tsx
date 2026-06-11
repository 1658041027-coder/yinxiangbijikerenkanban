import { useEffect, useMemo, useState } from 'react';
import { DatePicker } from '@/components/DatePicker';
import { DeferredRichEditor } from '@/components/DeferredRichEditor';
import { RecordsKeywordFilterBar } from '@/components/RecordsKeywordFilterBar';
import { TableMarqueeCell } from '@/components/TableMarqueeCell';
import { useRecordFocus } from '@/hooks/useRecordFocus';
import { usePageVisible } from '@/contexts/PageVisibilityContext';
import { useDialog } from '@/components/AppDialog';
import { api } from '@/lib/api';
import { formatDate, toDateValue, todayDateInput } from '@/lib/date';
import { isHtmlContent, stripHtml } from '@/lib/html';
import { moveCompletedRecordsLast } from '@/lib/recordStatus';

type TaskRow = Record<string, string>;
type Level = { id: string; name: string };

const PAGE_SIZES = [5, 10, 20, 50];

const STATUS_OPTIONS = [
  { value: 'pending', label: '待办' },
  { value: 'doing', label: '进行中' },
  { value: 'done', label: '完成' },
];

/** 需从数据中移除的无效分级名称 */
const REMOVED_LEVEL_NAMES = new Set(['321', '231521312512412']);

const EMPTY_FILTERS = {
  keyword: '',
};

export function TaskRecordsPanel({
  focusId,
  onFocusHandled,
}: {
  focusId?: string;
  onFocusHandled?: () => void;
} = {}) {
  const pageVisible = usePageVisible();
  const [rows, setRows] = useState<TaskRow[]>([]);
  const [levels, setLevels] = useState<Level[]>([]);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [modal, setModal] = useState<'add' | 'edit' | 'view' | null>(null);
  const [viewRow, setViewRow] = useState<TaskRow | null>(null);
  const [form, setForm] = useState(emptyForm());
  const dialog = useDialog();

  const reload = async () => {
    let lv = await api().levels.list();
    for (const level of lv) {
      if (REMOVED_LEVEL_NAMES.has(level.name)) {
        await api().levels.delete(level.id);
      }
    }
    lv = (await api().levels.list()).filter((l) => !REMOVED_LEVEL_NAMES.has(l.name));
    const list = await api().tasks.list();
    setLevels(lv);
    setRows(list);
  };

  useEffect(() => {
    reload();
  }, []);

  useEffect(() => {
    if (!pageVisible) setModal(null);
  }, [pageVisible]);

  const filtered = useMemo(() => {
    const kw = filters.keyword.trim().toLowerCase();
    const matched = rows.filter((r) => {
      const text = `${r.description || ''} ${r.result || ''} ${stripHtml(r.remark)} ${r.memo || ''}`.toLowerCase();
      if (kw && !text.includes(kw)) return false;
      return true;
    });
    return moveCompletedRecordsLast(matched);
  }, [rows, filters]);

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const rangeStart = total === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const rangeEnd = Math.min(safePage * pageSize, total);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const resetFilters = () => {
    setFilters(EMPTY_FILTERS);
    setPage(1);
  };

  const openAdd = () => {
    setForm(emptyForm());
    setModal('add');
  };

  const openEdit = (row: TaskRow) => {
    const levelId = levels.some((l) => l.id === row.level_id) ? row.level_id || '' : '';
    setForm({
      id: row.id,
      occurred_at: toDateValue(row.occurred_at) || todayDateInput(),
      due_date: toDateValue(row.due_date) || '',
      description: row.description || '',
      level_id: levelId,
      status: row.status || 'pending',
      result: row.result || '',
      remark: row.remark || '',
      memo: row.memo || '',
    });
    setModal('edit');
  };

  const openView = (row: TaskRow) => {
    setViewRow(row);
    setModal('view');
  };

  useRecordFocus(focusId, filtered, pageSize, setPage, openView, onFocusHandled);

  const saveForm = async () => {
    if (!form.description.trim()) return;
    await api().tasks.save(form);
    setModal(null);
    await reload();
    if (!form.id) setPage(1);
  };

  const remove = async (id: string) => {
    if (!await dialog.confirm({
      title: '删除任务记录',
      message: '确定删除这条任务记录？',
      confirmText: '删除',
      danger: true,
    })) return;
    await api().tasks.delete(id);
    await reload();
  };

  const patchTask = async (row: TaskRow, patch: { status?: string; level_id?: string }) => {
    const prev = row;
    const nextLevelName = patch.level_id !== undefined
      ? (levels.find((l) => l.id === patch.level_id)?.name || '')
      : row.level_name;
    setRows((list) => list.map((r) => (
      r.id === row.id ? { ...r, ...patch, level_name: nextLevelName } : r
    )));
    try {
      await api().tasks.save({ id: row.id, ...patch });
    } catch {
      setRows((list) => list.map((r) => (r.id === row.id ? prev : r)));
      await reload();
    }
  };

  return (
    <div className="records-panel tasks-panel">
      <RecordsKeywordFilterBar
        keyword={filters.keyword}
        placeholder="搜索描述、结果、正文或备注"
        onKeywordChange={(keyword) => {
          setFilters({ keyword });
          setPage(1);
        }}
        onSearch={() => setPage(1)}
        onReset={resetFilters}
        onAdd={openAdd}
      />

      <div className="card notes-table-card">
        <div className="table-wrap notes-table-wrap tasks-table-wrap">
          <table className="data-table notes-table tasks-table">
            <thead>
              <tr>
                <th>开始时间</th>
                <th>完成期限</th>
                <th>任务描述</th>
                <th>分级</th>
                <th>状态</th>
                <th className="col-body">结果 / 正文</th>
                <th className="col-memo">备注</th>
                <th className="col-actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="empty-cell">
                    暂无数据，可调整筛选或点击「+ 新增」
                  </td>
                </tr>
              ) : (
                pageRows.map((r) => (
                  <tr key={r.id}>
                    <td className="col-time">{formatDate(r.occurred_at)}</td>
                    <td className="col-time">{r.due_date ? formatDate(r.due_date) : '—'}</td>
                    <td className="col-desc">
                      <TableMarqueeCell value={r.description} showTooltip={false} />
                    </td>
                    <td className="col-level">
                      <InlineLevelSelect
                        value={levels.some((l) => l.id === r.level_id) ? (r.level_id || '') : ''}
                        levels={levels}
                        onChange={(level_id) => void patchTask(r, { level_id })}
                      />
                    </td>
                    <td className="col-status">
                      <InlineStatusSelect
                        value={r.status || 'pending'}
                        onChange={(status) => void patchTask(r, { status })}
                      />
                    </td>
                    <td className="col-body">
                      <TableMarqueeCell value={taskBodyText(r.result, r.remark)} showTooltip={false} />
                    </td>
                    <td className="col-memo">
                      <TableMarqueeCell value={r.memo} showTooltip={false} />
                    </td>
                    <td className="col-actions">
                      <button type="button" className="btn btn-table" onClick={() => openEdit(r)}>
                        编辑
                      </button>
                      <button type="button" className="btn btn-table" onClick={() => openView(r)}>
                        查看
                      </button>
                      <button type="button" className="btn btn-table btn-table-danger" onClick={() => remove(r.id)}>
                        删除
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card notes-pagination-card">
        <div className="notes-pagination">
          <span className="notes-pagination-info">
            显示 {rangeStart}-{rangeEnd} 条，共 {total} 条
          </span>
          <label className="notes-page-size">
            每页
            <select
              className="select"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
            >
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n} 条
                </option>
              ))}
            </select>
          </label>
          <div className="notes-pagination-btns">
            <button type="button" className="btn" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
              上一页
            </button>
            <button type="button" className="btn btn-page active" disabled>
              {safePage}
            </button>
            <button type="button" className="btn" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
              下一页
            </button>
          </div>
        </div>
      </div>

      {(modal === 'add' || modal === 'edit') && (
        <Modal title={modal === 'edit' ? '编辑任务记录' : '新增任务记录'} wide onClose={() => setModal(null)}>
          <div className="notes-form-vertical">
            <div className="notes-form-row-2">
              <label className="notes-form-field">
                <span>开始时间</span>
                <DatePicker value={form.occurred_at} onChange={(occurred_at) => setForm({ ...form, occurred_at })} />
              </label>
              <label className="notes-form-field">
                <span>完成期限</span>
                <DatePicker value={form.due_date} placeholder="年/月/日" onChange={(due_date) => setForm({ ...form, due_date })} />
              </label>
            </div>
            <label className="notes-form-field">
              <span>任务描述</span>
              <input className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </label>
            <div className="notes-form-row-2">
              <label className="notes-form-field">
                <span>事件分级</span>
                <select className="select" value={form.level_id} onChange={(e) => setForm({ ...form, level_id: e.target.value })}>
                  <option value="">未分级</option>
                  {levels.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="notes-form-field">
                <span>事件状态</span>
                <select className="select" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  {STATUS_OPTIONS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="notes-form-field">
              <span>结果</span>
              <input className="input" value={form.result} onChange={(e) => setForm({ ...form, result: e.target.value })} />
            </label>
            <div className="notes-form-field">
              <span>正文</span>
              <DeferredRichEditor
                content={form.remark}
                onChange={(remark) => setForm({ ...form, remark })}
                placeholder="详细说明、记录内容…"
                minHeight={220}
              />
            </div>
            <label className="notes-form-field">
              <span>备注</span>
              <input className="input" value={form.memo} onChange={(e) => setForm({ ...form, memo: e.target.value })} placeholder="补充说明、标签等" />
            </label>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={() => setModal(null)}>
              取消
            </button>
            <button type="button" className="btn btn-primary" onClick={saveForm}>
              保存
            </button>
          </div>
        </Modal>
      )}

      {modal === 'view' && viewRow && (
        <Modal title="查看任务记录" wide closeOnBackdrop onClose={() => setModal(null)}>
          <dl className="notes-view-dl">
            <dt>开始时间</dt>
            <dd>{formatDate(viewRow.occurred_at)}</dd>
            <dt>完成期限</dt>
            <dd>{viewRow.due_date ? formatDate(viewRow.due_date) : '—'}</dd>
            <dt>任务描述</dt>
            <dd>{viewRow.description}</dd>
            <dt>分级</dt>
            <dd>
              <LevelTag name={viewRow.level_name} />
            </dd>
            <dt>状态</dt>
            <dd>
              <StatusTag status={viewRow.status} />
            </dd>
            <dt>结果</dt>
            <dd>{viewRow.result || '—'}</dd>
            <dt>正文</dt>
            <dd className="notes-view-body">
              {viewRow.remark ? (
                isHtmlContent(viewRow.remark) ? (
                  <div className="rich-html-content" dangerouslySetInnerHTML={{ __html: viewRow.remark }} />
                ) : (
                  <p>{viewRow.remark}</p>
                )
              ) : (
                '—'
              )}
            </dd>
            <dt>备注</dt>
            <dd>{viewRow.memo || '—'}</dd>
          </dl>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={() => { setModal('edit'); openEdit(viewRow); }}>
              编辑
            </button>
            <button type="button" className="btn btn-primary" onClick={() => setModal(null)}>
              关闭
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function emptyForm() {
  return {
    id: '',
    occurred_at: todayDateInput(),
    due_date: '',
    description: '',
    level_id: '',
    status: 'pending',
    result: '',
    remark: '',
    memo: '',
  };
}

function LevelTag({ name }: { name?: string }) {
  if (!name) return <span className="tag-pill tag-level-default">未分级</span>;
  return <span className={`tag-pill ${levelTagClass(name)}`}>{name}</span>;
}

function levelTagClass(name: string) {
  if (/紧急|高/.test(name)) return 'tag-level-urgent';
  if (/重要/.test(name)) return 'tag-level-important';
  if (/一般|中|低/.test(name)) return 'tag-level-normal';
  return 'tag-level-default';
}

function StatusTag({ status }: { status?: string }) {
  const label = STATUS_OPTIONS.find((s) => s.value === status)?.label || status || '—';
  const cls =
    status === 'doing' ? 'tag-status-doing' : status === 'done' ? 'tag-status-done' : status === 'pending' ? 'tag-status-pending' : 'tag-status-default';
  return <span className={`tag-pill ${cls}`}>{label}</span>;
}

function InlineStatusSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const statusClass =
    value === 'doing' ? 'tag-status-doing' : value === 'done' ? 'tag-status-done' : value === 'pending' ? 'tag-status-pending' : 'tag-status-default';
  return (
    <select
      className={`table-inline-tag-select tag-pill ${statusClass}`}
      value={value}
      title="点击更改状态"
      aria-label="任务状态"
      onChange={(e) => onChange(e.target.value)}
      onClick={(e) => e.stopPropagation()}
    >
      {STATUS_OPTIONS.map((s) => (
        <option key={s.value} value={s.value}>
          {s.label}
        </option>
      ))}
    </select>
  );
}

function InlineLevelSelect({
  value,
  levels,
  onChange,
}: {
  value: string;
  levels: Level[];
  onChange: (levelId: string) => void;
}) {
  const levelName = levels.find((l) => l.id === value)?.name || '';
  const levelClass = levelName ? levelTagClass(levelName) : 'tag-level-default';
  return (
    <select
      className={`table-inline-tag-select tag-pill ${levelClass}`}
      value={value}
      title="点击更改分级"
      aria-label="任务分级"
      onChange={(e) => onChange(e.target.value)}
      onClick={(e) => e.stopPropagation()}
    >
      <option value="">未分级</option>
      {levels.map((l) => (
        <option key={l.id} value={l.id}>
          {l.name}
        </option>
      ))}
    </select>
  );
}

function taskBodyText(result?: string, remark?: string) {
  return `${result || ''} ${stripHtml(remark)}`.replace(/\s+/g, ' ').trim();
}

function Modal({
  title,
  children,
  onClose,
  wide,
  closeOnBackdrop = false,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
  closeOnBackdrop?: boolean;
}) {
  return (
    <div className="modal-overlay" onClick={closeOnBackdrop ? onClose : undefined}>
      <div className={`modal-card ${wide ? 'modal-card-wide' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">{title}</div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
