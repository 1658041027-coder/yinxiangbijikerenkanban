import { useEffect, useMemo, useState } from 'react';
import { DateTimePicker } from '@/components/DatePicker';
import { DeferredRichEditor } from '@/components/DeferredRichEditor';
import { RecordsKeywordFilterBar } from '@/components/RecordsKeywordFilterBar';
import { TableMarqueeCell } from '@/components/TableMarqueeCell';
import { useRecordFocus } from '@/hooks/useRecordFocus';
import { usePageVisible } from '@/contexts/PageVisibilityContext';
import { useDialog } from '@/components/AppDialog';
import { api } from '@/lib/api';
import { formatDateTime, nowLocalInput, toDateTimeValue } from '@/lib/date';
import { isHtmlContent, stripHtml } from '@/lib/html';

type NoteRow = Record<string, string>;

const PAGE_SIZES = [5, 10, 20, 50];

const EMPTY_FILTERS = {
  keyword: '',
};

export function ImportantNotesPanel({
  focusId,
  onFocusHandled,
  pageVisible: pageVisibleProp,
}: {
  focusId?: string;
  onFocusHandled?: () => void;
  pageVisible?: boolean;
} = {}) {
  const pageVisibleFromContext = usePageVisible();
  const pageVisible = pageVisibleProp ?? pageVisibleFromContext;
  const [rows, setRows] = useState<NoteRow[]>([]);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [modal, setModal] = useState<'add' | 'edit' | 'view' | null>(null);
  const [viewRow, setViewRow] = useState<NoteRow | null>(null);
  const dialog = useDialog();
  const [form, setForm] = useState({
    id: '',
    occurred_at: nowLocalInput(),
    location: '',
    event: '',
    remark: '',
    memo: '',
  });

  const reload = async () => {
    const list = await api().importantNotes.list();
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
    return rows.filter((r) => {
      const text = `${r.event || ''} ${r.location || ''} ${stripHtml(r.remark)} ${r.memo || ''}`.toLowerCase();
      if (kw && !text.includes(kw)) return false;
      return true;
    });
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
    setForm({ id: '', occurred_at: nowLocalInput(), location: '', event: '', remark: '', memo: '' });
    setModal('add');
  };

  const openEdit = (row: NoteRow) => {
    setForm({
      id: row.id,
      occurred_at: toDateTimeValue(row.occurred_at) || nowLocalInput(),
      location: row.location || '',
      event: row.event || '',
      remark: row.remark || '',
      memo: row.memo || '',
    });
    setModal('edit');
  };

  const openView = (row: NoteRow) => {
    setViewRow(row);
    setModal('view');
  };

  useRecordFocus(focusId, filtered, pageSize, setPage, openView, onFocusHandled);

  const saveForm = async () => {
    if (!form.event.trim()) return;
    await api().importantNotes.save(form);
    setModal(null);
    await reload();
    if (!form.id) setPage(1);
  };

  const remove = async (id: string) => {
    if (!await dialog.confirm({
      title: '删除重要记事',
      message: '确定删除这条重要记事？',
      confirmText: '删除',
      danger: true,
    })) return;
    await api().importantNotes.delete(id);
    await reload();
  };

  return (
    <div className="important-notes-page">
      <RecordsKeywordFilterBar
        keyword={filters.keyword}
        placeholder="搜索事件、地点、正文或备注"
        onKeywordChange={(keyword) => {
          setFilters({ keyword });
          setPage(1);
        }}
        onSearch={() => setPage(1)}
        onReset={resetFilters}
        onAdd={openAdd}
      />

      <div className="card notes-table-card">
        <div className="table-wrap notes-table-wrap">
          <table className="data-table notes-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>地点</th>
                <th>事件</th>
                <th className="col-body">正文</th>
                <th className="col-memo">备注</th>
                <th className="col-actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="empty-cell">
                    暂无数据，可调整筛选或点击「+ 新增」
                  </td>
                </tr>
              ) : (
                pageRows.map((r) => (
                  <tr key={r.id}>
                    <td className="col-time">{formatDateTime(r.occurred_at)}</td>
                    <td className="col-location">
                      <TableMarqueeCell value={r.location} showTooltip={false} />
                    </td>
                    <td className="col-event">
                      <TableMarqueeCell value={r.event} showTooltip={false} />
                    </td>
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
            <button
              type="button"
              className="btn"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              上一页
            </button>
            <button type="button" className="btn btn-page active" disabled>
              {safePage}
            </button>
            <button
              type="button"
              className="btn"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              下一页
            </button>
          </div>
        </div>
      </div>

      {(modal === 'add' || modal === 'edit') && (
        <Modal title={modal === 'edit' ? '编辑重要记事' : '新增重要记事'} wide onClose={() => setModal(null)}>
          <div className="notes-form-vertical">
            <label className="notes-form-field">
              <span>时间</span>
              <DateTimePicker value={form.occurred_at} onChange={(occurred_at) => setForm({ ...form, occurred_at })} />
            </label>
            <label className="notes-form-field">
              <span>地点</span>
              <input className="input" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
            </label>
            <label className="notes-form-field">
              <span>事件</span>
              <input className="input" value={form.event} onChange={(e) => setForm({ ...form, event: e.target.value })} />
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
        <Modal title="查看重要记事" wide closeOnBackdrop onClose={() => setModal(null)}>
          <dl className="notes-view-dl">
            <dt>时间</dt>
            <dd>{formatDateTime(viewRow.occurred_at)}</dd>
            <dt>地点</dt>
            <dd>{viewRow.location || '—'}</dd>
            <dt>事件</dt>
            <dd>{viewRow.event}</dd>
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
            <button type="button" className="btn btn-primary" onClick={() => setModal(null)}>
              关闭
            </button>
          </div>
        </Modal>
      )}
    </div>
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
