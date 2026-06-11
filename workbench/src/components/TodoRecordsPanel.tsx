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

type TodoRow = Record<string, string>;

const PAGE_SIZES = [5, 10, 20, 50];

const STATUS_OPTIONS = [
  { value: 'pending', label: '待处理' },
  { value: 'done', label: '已完成' },
];

const EMPTY_FILTERS = {
  keyword: '',
};

export function TodoRecordsPanel({
  focusId,
  onFocusHandled,
}: {
  focusId?: string;
  onFocusHandled?: () => void;
} = {}) {
  const pageVisible = usePageVisible();
  const [rows, setRows] = useState<TodoRow[]>([]);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [modal, setModal] = useState<'add' | 'edit' | 'view' | null>(null);
  const [viewRow, setViewRow] = useState<TodoRow | null>(null);
  const [form, setForm] = useState(emptyForm());
  const dialog = useDialog();

  const reload = async () => {
    const list = await api().todos.list();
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
      const text = `${r.title || ''} ${stripHtml(r.remark)} ${r.memo || ''}`.toLowerCase();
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

  const openEdit = (row: TodoRow) => {
    setForm({
      id: row.id,
      title: row.title || '',
      occurred_at: toDateValue(row.occurred_at || row.created_at) || todayDateInput(),
      due_date: toDateValue(row.due_date) || '',
      status: row.status || 'pending',
      remark: row.remark || '',
      memo: row.memo || '',
    });
    setModal('edit');
  };

  const openView = (row: TodoRow) => {
    setViewRow(row);
    setModal('view');
  };

  useRecordFocus(focusId, filtered, pageSize, setPage, openView, onFocusHandled);

  const saveForm = async () => {
    if (!form.title.trim()) return;
    await api().todos.save(form);
    setModal(null);
    await reload();
    if (!form.id) setPage(1);
  };

  const remove = async (id: string) => {
    if (!await dialog.confirm({
      title: '删除待办事项',
      message: '确定删除这条待办事项？',
      confirmText: '删除',
      danger: true,
    })) return;
    await api().todos.delete(id);
    await reload();
  };

  const patchTodo = async (row: TodoRow, status: string) => {
    const prev = row;
    setRows((list) => list.map((r) => (r.id === row.id ? { ...r, status } : r)));
    try {
      await api().todos.save({ id: row.id, status });
    } catch {
      setRows((list) => list.map((r) => (r.id === row.id ? prev : r)));
      await reload();
    }
  };

  return (
    <div className="records-panel todos-panel">
      <RecordsKeywordFilterBar
        keyword={filters.keyword}
        placeholder="搜索待办事项、正文或备注"
        onKeywordChange={(keyword) => {
          setFilters({ keyword });
          setPage(1);
        }}
        onSearch={() => setPage(1)}
        onReset={resetFilters}
        onAdd={openAdd}
      />

      <div className="card notes-table-card">
        <div className="table-wrap notes-table-wrap todos-table-wrap">
          <table className="data-table notes-table todos-table">
            <thead>
              <tr>
                <th>待办事项</th>
                <th>开始时间</th>
                <th>状态</th>
                <th>完成期限</th>
                <th className="col-body">正文</th>
                <th className="col-memo">备注</th>
                <th className="col-actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty-cell">
                    暂无数据，可调整筛选或点击「+ 新增」
                  </td>
                </tr>
              ) : (
                pageRows.map((r) => (
                  <tr key={r.id}>
                    <td className="col-title">
                      <TableMarqueeCell value={r.title} showTooltip={false} />
                    </td>
                    <td className="col-time">{formatDate(r.occurred_at || r.created_at)}</td>
                    <td className="col-status">
                      <InlineTodoStatusSelect
                        value={r.status || 'pending'}
                        onChange={(status) => void patchTodo(r, status)}
                      />
                    </td>
                    <td className="col-time">{r.due_date ? formatDate(r.due_date) : '—'}</td>
                    <td className="col-body">
                      <TableMarqueeCell value={stripHtml(r.remark)} showTooltip={false} />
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
        <Modal title={modal === 'edit' ? '编辑待办事项' : '新增待办事项'} wide onClose={() => setModal(null)}>
          <div className="notes-form-vertical">
            <label className="notes-form-field">
              <span>待办事项</span>
              <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </label>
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
            <label className="notes-form-field notes-form-field-compact">
              <span>状态</span>
              <select className="select select-compact" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {STATUS_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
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
        <Modal title="查看待办事项" wide closeOnBackdrop onClose={() => setModal(null)}>
          <dl className="notes-view-dl">
            <dt>待办事项</dt>
            <dd>{viewRow.title}</dd>
            <dt>开始时间</dt>
            <dd>{formatDate(viewRow.occurred_at || viewRow.created_at)}</dd>
            <dt>状态</dt>
            <dd>
              <TodoStatusTag status={viewRow.status} />
            </dd>
            <dt>完成期限</dt>
            <dd>{viewRow.due_date ? formatDate(viewRow.due_date) : '—'}</dd>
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
    title: '',
    occurred_at: todayDateInput(),
    due_date: '',
    status: 'pending',
    remark: '',
    memo: '',
  };
}

function TodoStatusTag({ status }: { status?: string }) {
  const label = STATUS_OPTIONS.find((s) => s.value === status)?.label || '—';
  const cls = status === 'done' ? 'tag-status-done' : 'tag-status-pending';
  return <span className={`tag-pill ${cls}`}>{label}</span>;
}

function InlineTodoStatusSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const statusClass = value === 'done' ? 'tag-status-done' : 'tag-status-pending';
  return (
    <select
      className={`table-inline-tag-select tag-pill ${statusClass}`}
      value={value}
      title="点击更改状态"
      aria-label="待办状态"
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
