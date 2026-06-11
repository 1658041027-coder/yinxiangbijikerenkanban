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

type MeetingRow = Record<string, string>;

const PAGE_SIZES = [5, 10, 20, 50];

const EMPTY_FILTERS = {
  keyword: '',
};

export function MeetingRecordsPanel({
  focusId,
  onFocusHandled,
}: {
  focusId?: string;
  onFocusHandled?: () => void;
} = {}) {
  const pageVisible = usePageVisible();
  const [rows, setRows] = useState<MeetingRow[]>([]);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [modal, setModal] = useState<'add' | 'edit' | 'view' | null>(null);
  const [viewRow, setViewRow] = useState<MeetingRow | null>(null);
  const [form, setForm] = useState(emptyForm());
  const [participantDraft, setParticipantDraft] = useState('');
  const [participantList, setParticipantList] = useState<string[]>([]);
  const dialog = useDialog();

  const reload = async () => {
    setRows(await api().meetings.list());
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
      const text = `${r.title || ''} ${stripHtml(r.summary)} ${r.memo || ''}`.toLowerCase();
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

  const loadParticipants = (raw?: string) => {
    setParticipantList(parseParticipants(raw));
    setParticipantDraft('');
  };

  const openAdd = () => {
    setForm(emptyForm());
    loadParticipants('');
    setModal('add');
  };

  const openEdit = (row: MeetingRow) => {
    setForm({
      id: row.id,
      occurred_at: toDateTimeValue(row.occurred_at) || nowLocalInput(),
      title: row.title || '',
      participants: row.participants || '',
      summary: row.summary || '',
      memo: row.memo || '',
    });
    loadParticipants(row.participants);
    setModal('edit');
  };

  const openView = (row: MeetingRow) => {
    setViewRow(row);
    setModal('view');
  };

  useRecordFocus(focusId, filtered, pageSize, setPage, openView, onFocusHandled);

  const addParticipant = () => {
    const name = participantDraft.trim();
    if (!name) return;
    if (participantList.includes(name)) {
      setParticipantDraft('');
      return;
    }
    setParticipantList((list) => [...list, name]);
    setParticipantDraft('');
  };

  const removeParticipant = (name: string) => {
    setParticipantList((list) => list.filter((n) => n !== name));
  };

  const saveForm = async () => {
    if (!form.title.trim()) return;
    const payload = { ...form, participants: participantList.join('、') };
    await api().meetings.save(payload);
    setModal(null);
    await reload();
    if (!form.id) setPage(1);
  };

  const remove = async (id: string) => {
    if (!await dialog.confirm({
      title: '删除会议记录',
      message: '确定删除这条会议记录？',
      confirmText: '删除',
      danger: true,
    })) return;
    await api().meetings.delete(id);
    await reload();
  };

  return (
    <div className="records-panel meetings-panel">
      <RecordsKeywordFilterBar
        keyword={filters.keyword}
        placeholder="搜索会议名称、纪要或备注"
        onKeywordChange={(keyword) => {
          setFilters({ keyword });
          setPage(1);
        }}
        onSearch={() => setPage(1)}
        onReset={resetFilters}
        onAdd={openAdd}
      />

      <div className="card notes-table-card">
        <div className="table-wrap notes-table-wrap meetings-table-wrap">
          <table className="data-table notes-table meetings-table">
            <thead>
              <tr>
                <th>时间</th>
                <th>会议名称</th>
                <th>参与人员</th>
                <th className="col-body">简单纪要</th>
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
                    <td className="col-title">
                      <TableMarqueeCell value={r.title} showTooltip={false} />
                    </td>
                    <td className="col-participants">
                      <TableMarqueeCell value={r.participants} showTooltip={false} />
                    </td>
                    <td className="col-body">
                      <TableMarqueeCell value={stripHtml(r.summary)} showTooltip={false} />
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
        <Modal
          title={modal === 'edit' ? '编辑会议记录' : '新增会议记录'}
          subtitle="新增完成后会自动返回当前模块的列表页。"
          wide
          onClose={() => setModal(null)}
        >
          <div className="notes-form-vertical">
            <label className="notes-form-field">
              <span>时间</span>
              <DateTimePicker value={form.occurred_at} onChange={(occurred_at) => setForm({ ...form, occurred_at })} />
            </label>
            <label className="notes-form-field">
              <span>会议名称</span>
              <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </label>
            <div className="notes-form-field">
              <span>参与人员</span>
              <div className="participant-input-wrap">
                <div className="participant-capsules">
                  {participantList.map((name) => (
                    <span key={name} className="participant-capsule">
                      {name}
                      <button type="button" aria-label={`移除${name}`} onClick={() => removeParticipant(name)}>
                        ×
                      </button>
                    </span>
                  ))}
                  <input
                    className="participant-input"
                    placeholder="输入姓名后回车，自动生成参与人员胶囊"
                    value={participantDraft}
                    onChange={(e) => setParticipantDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        addParticipant();
                      }
                    }}
                  />
                </div>
                <button type="button" className="btn participant-add-btn" onClick={addParticipant}>
                  添加
                </button>
              </div>
              <p className="participant-hint">回车后会生成姓名胶囊，支持逐个删除。</p>
            </div>
            <div className="notes-form-field">
              <span>会议纪要</span>
              <DeferredRichEditor
                content={form.summary}
                onChange={(summary) => setForm({ ...form, summary })}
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
              返回列表
            </button>
            <button type="button" className="btn btn-primary" onClick={saveForm}>
              保存
            </button>
          </div>
        </Modal>
      )}

      {modal === 'view' && viewRow && (
        <Modal title="查看会议记录" wide closeOnBackdrop onClose={() => setModal(null)}>
          <dl className="notes-view-dl">
            <dt>时间</dt>
            <dd>{formatDateTime(viewRow.occurred_at)}</dd>
            <dt>会议名称</dt>
            <dd>{viewRow.title}</dd>
            <dt>参与人员</dt>
            <dd>{viewRow.participants || '—'}</dd>
            <dt>会议纪要</dt>
            <dd className="notes-view-body">
              {viewRow.summary ? (
                isHtmlContent(viewRow.summary) ? (
                  <div className="rich-html-content" dangerouslySetInnerHTML={{ __html: viewRow.summary }} />
                ) : (
                  <p>{viewRow.summary}</p>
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
    occurred_at: nowLocalInput(),
    title: '',
    participants: '',
    summary: '',
    memo: '',
  };
}

function parseParticipants(raw?: string) {
  if (!raw) return [];
  return raw
    .split(/[、,，;；\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide,
  closeOnBackdrop = false,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
  closeOnBackdrop?: boolean;
}) {
  return (
    <div className="modal-overlay" onClick={closeOnBackdrop ? onClose : undefined}>
      <div className={`modal-card ${wide ? 'modal-card-wide' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header meeting-modal-header">
          <div>
            <div className="modal-title">{title}</div>
            {subtitle && <div className="modal-subtitle">{subtitle}</div>}
          </div>
          <button type="button" className="btn" onClick={onClose}>
            返回列表
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
