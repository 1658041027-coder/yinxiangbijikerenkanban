import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Download, FilePlus2, Plus, Search, Upload } from 'lucide-react';
import { api } from '@/lib/api';
import { DatePicker } from '@/components/DatePicker';
import { TableMarqueeCell } from '@/components/TableMarqueeCell';
import { useDialog } from '@/components/AppDialog';
import { formatDate } from '@/lib/date';
import { DeferredQuizRichField, preloadQuizRichField } from '@/components/DeferredQuizRichField';
import { QuizHtmlContent } from '@/components/QuizHtmlContent';
import { isQuizHtmlEmpty, quizHtmlToPlainText } from '@/lib/quizHtml';

type ProblemRow = Record<string, string>;
type Category = { id: string; name: string };

const EMPTY_FILTERS = {
  keyword: '',
  projectName: '',
  categoryId: '',
};

type ProblemForm = {
  id?: string;
  occurred_at: string;
  project_name: string;
  category_id: string;
  description: string;
  measures: string;
  remark: string;
};

const EMPTY_FORM: ProblemForm = {
  occurred_at: '',
  project_name: '',
  category_id: '',
  description: '',
  measures: '',
  remark: '',
};

function isProblemClosed(row: ProblemRow) {
  return !isQuizHtmlEmpty(row.measures || '') || /已关闭/.test(quizHtmlToPlainText(row.remark || ''));
}

import type { ProblemsFocus } from '@/lib/problemsNav';

export function ProblemsPage({
  focus,
  onFocusHandled,
}: {
  focus?: ProblemsFocus | null;
  onFocusHandled?: () => void;
}) {
  const [rows, setRows] = useState<ProblemRow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [catName, setCatName] = useState('');
  const [deleteCategoryId, setDeleteCategoryId] = useState('');
  const [categoryModal, setCategoryModal] = useState(false);
  const [modal, setModal] = useState<'add' | 'edit' | 'view' | null>(null);
  const [viewRow, setViewRow] = useState<ProblemRow | null>(null);
  const [form, setForm] = useState<ProblemForm>(EMPTY_FORM);
  const dialog = useDialog();

  const reload = async () => {
    const [r, c] = await Promise.all([api().problems.list(), api().problems.listCategories()]);
    setRows([...r]);
    setCategories([...c]);
  };

  useEffect(() => { void reload(); }, []);

  useEffect(() => {
    if (modal === 'add' || modal === 'edit') void preloadQuizRichField();
  }, [modal]);

  useEffect(() => {
    if (!focus?.id || rows.length === 0) return;
    const row = rows.find((r) => r.id === focus.id);
    if (!row) return;
    openView(row);
    onFocusHandled?.();
  }, [focus?.id, rows]);

  const projectOptions = useMemo(() => {
    const names = new Set<string>();
    for (const r of rows) {
      const name = r.project_name?.trim();
      if (name) names.add(name);
    }
    return [...names].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  }, [rows]);

  const filtered = useMemo(() => {
    const kw = filters.keyword.trim().toLowerCase();
    return rows.filter((r) => {
      const text = [
        r.project_name,
        r.category_name,
        quizHtmlToPlainText(r.description),
        quizHtmlToPlainText(r.measures),
        quizHtmlToPlainText(r.remark),
      ].join(' ').toLowerCase();
      if (kw && !text.includes(kw)) return false;
      if (filters.projectName && r.project_name !== filters.projectName) return false;
      if (filters.categoryId && r.category_id !== filters.categoryId) return false;
      return true;
    });
  }, [rows, filters]);

  const openCount = filtered.filter((r) => !isProblemClosed(r)).length;
  const closedCount = filtered.length - openCount;

  const resetFilters = () => setFilters(EMPTY_FILTERS);

  const openAdd = () => {
    setForm(EMPTY_FORM);
    setModal('add');
  };

  const openView = (row: ProblemRow) => {
    setViewRow(row);
    setModal('view');
  };

  const openEdit = (row: ProblemRow) => {
    setForm({
      id: row.id,
      occurred_at: row.occurred_at || '',
      project_name: row.project_name || '',
      category_id: row.category_id || '',
      description: row.description || '',
      measures: row.measures || '',
      remark: row.remark || '',
    });
    setViewRow(null);
    setModal('edit');
  };

  const saveForm = async () => {
    if (isQuizHtmlEmpty(form.description) && !form.project_name?.trim()) {
      await dialog.alert('请至少填写问题描述或所在项目');
      return;
    }
    await api().problems.save({ ...form, problem_type: '' });
    setModal(null);
    setForm(EMPTY_FORM);
    await reload();
  };

  const removeRow = async (id: string) => {
    if (!await dialog.confirm({
      title: '删除问题记录',
      message: '确定删除这条问题记录？',
      confirmText: '删除',
      danger: true,
    })) return;
    await api().problems.delete(id);
    await reload();
  };

  const addCategory = async () => {
    const name = catName.trim();
    if (!name) return;
    await api().problems.createCategory(name);
    setCatName('');
    await reload();
  };

  const deleteCategory = async () => {
    if (!deleteCategoryId) return;
    const cat = categories.find((c) => c.id === deleteCategoryId);
    if (!cat) return;
    if (!await dialog.confirm({
      title: '删除问题分类',
      message: `确定删除分类「${cat.name}」？已归入该分类的问题将变为未分类。`,
      confirmText: '删除',
      danger: true,
    })) return;
    await api().problems.deleteCategory(deleteCategoryId);
    if (form.category_id === deleteCategoryId) {
      setForm((prev) => ({ ...prev, category_id: '' }));
    }
    if (filters.categoryId === deleteCategoryId) {
      setFilters((prev) => ({ ...prev, categoryId: '' }));
    }
    setDeleteCategoryId('');
    await reload();
  };

  const handleImportExcel = async () => {
    const result = await api().problems.importExcel();
    await reload();
    if (result.imported > 0) {
      await dialog.alert(`已成功导入 ${result.imported} 条问题记录`, '导入完成');
    } else {
      await dialog.alert('未导入任何数据。请确认是问题库导出的 .xlsx（含表头），且至少有一行文字或内嵌图片。', '导入结果');
    }
  };

  const handleExportExcel = async () => {
    if (filtered.length === 0) {
      await dialog.alert('没有可导出的数据');
      return;
    }
    const ok = await api().problems.exportExcel(filtered);
    if (!ok) await dialog.alert('导出失败或已取消');
  };

  return (
    <div className="problems-page">
      <div className="card problems-filter-card">
        <div className="problems-filter-bar">
          <label className="problems-search-field">
            <Search size={16} className="problems-search-icon" />
            <input
              className="input"
              placeholder="搜索项目、分类、问题描述、处理措施或备注"
              value={filters.keyword}
              onChange={(e) => setFilters({ ...filters, keyword: e.target.value })}
            />
          </label>
          <label className="problems-filter-field">
            <span>项目筛选</span>
            <select
              className="select"
              value={filters.projectName}
              onChange={(e) => setFilters({ ...filters, projectName: e.target.value })}
            >
              <option value="">全部项目</option>
              {projectOptions.map((name) => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </label>
          <label className="problems-filter-field">
            <span>分类筛选</span>
            <select
              className="select"
              value={filters.categoryId}
              onChange={(e) => setFilters({ ...filters, categoryId: e.target.value })}
            >
              <option value="">全部分类</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        </div>
        <div className="problems-toolbar">
          <button type="button" className="btn btn-primary problems-btn-new" onClick={openAdd}>
            <FilePlus2 size={16} />
            新建问题
          </button>
          <button type="button" className="btn" onClick={() => setCategoryModal(true)}>
            <Plus size={16} />
            新增分类
          </button>
          <button type="button" className="btn" onClick={() => void handleImportExcel()}>
            <Download size={16} />
            导入 Excel
          </button>
          <button type="button" className="btn" onClick={() => void handleExportExcel()}>
            <Upload size={16} />
            导出 Excel
          </button>
          <button type="button" className="btn btn-ghost" onClick={resetFilters}>清空筛选</button>
        </div>
      </div>

      <div className="card problems-ledger-card">
        <div className="problems-ledger-head">
          <div>
            <h2 className="problems-ledger-title">问题库</h2>
            <p className="problems-ledger-sub">
              当前筛选结果 {filtered.length} 条。列表字段与新建问题一致，可通过操作列查看、编辑或删除。
            </p>
          </div>
          <div className="problems-ledger-stats">
            <span className="problems-stat-open">未关闭 {openCount}</span>
            <span className="problems-stat-closed">已关闭 {closedCount}</span>
          </div>
        </div>

        <div className="table-wrap problems-table-wrap">
          <table className="data-table problems-ledger-table">
            <thead>
              <tr>
                <th>问题产生时间</th>
                <th>问题所在项目</th>
                <th>问题分类</th>
                <th>问题描述</th>
                <th>处理措施</th>
                <th>备注</th>
                <th className="col-actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="empty-cell">暂无数据，可调整筛选或点击「新建问题」</td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id} className="problems-ledger-row">
                    <td className="problems-cell-time">{formatDate(r.occurred_at)}</td>
                    <td className="problems-cell-project">
                      <TableMarqueeCell value={r.project_name} showTooltip={false} />
                    </td>
                    <td className="problems-cell-category">
                      <TableMarqueeCell value={r.category_name || '未分类'} />
                    </td>
                    <td className="problems-cell-desc">
                      <TableMarqueeCell value={quizHtmlToPlainText(r.description)} showTooltip={false} />
                    </td>
                    <td className="problems-cell-measures">
                      <TableMarqueeCell value={quizHtmlToPlainText(r.measures)} showTooltip={false} />
                    </td>
                    <td className="problems-cell-remark">
                      <TableMarqueeCell value={quizHtmlToPlainText(r.remark)} showTooltip={false} />
                    </td>
                    <td className="col-actions">
                      <button type="button" className="btn btn-table" onClick={() => openView(r)}>查看</button>
                      <button type="button" className="btn btn-table" onClick={() => openEdit(r)}>编辑</button>
                      <button type="button" className="btn btn-table btn-table-danger" onClick={() => void removeRow(r.id)}>删除</button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {categoryModal && (
        <Modal title="管理问题分类" onClose={() => setCategoryModal(false)}>
          <div className="problem-category-row">
            <input
              className="input"
              placeholder="新分类名称"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void addCategory(); }}
            />
            <button type="button" className="btn btn-primary" onClick={() => void addCategory()}>添加分类</button>
          </div>
          <div className="problem-category-row" style={{ marginTop: 10 }}>
            <select
              className="select problem-category-delete-select"
              value={deleteCategoryId}
              onChange={(e) => setDeleteCategoryId(e.target.value)}
            >
              <option value="">选择要删除的分类</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button
              type="button"
              className="btn btn-danger"
              disabled={!deleteCategoryId}
              onClick={() => void deleteCategory()}
            >
              删除分类
            </button>
          </div>
        </Modal>
      )}

      {modal === 'view' && viewRow && (
        <Modal title="查看问题" onClose={() => setModal(null)}>
          <dl className="notes-view-dl">
            <dt>问题产生时间</dt>
            <dd>{formatDate(viewRow.occurred_at)}</dd>
            <dt>问题所在项目</dt>
            <dd>{viewRow.project_name || '—'}</dd>
            <dt>问题分类</dt>
            <dd>{viewRow.category_name || '未分类'}</dd>
            <dt>问题描述</dt>
            <dd className="notes-view-body">
              <QuizHtmlContent html={viewRow.description} className="quiz-view-text" />
            </dd>
            <dt>处理措施</dt>
            <dd className="notes-view-body">
              <QuizHtmlContent html={viewRow.measures} className="quiz-view-text" />
            </dd>
            <dt>备注</dt>
            <dd className="notes-view-body">
              <QuizHtmlContent html={viewRow.remark} className="quiz-view-text" />
            </dd>
          </dl>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={() => setModal(null)}>关闭</button>
            <button type="button" className="btn btn-primary" onClick={() => openEdit(viewRow)}>编辑</button>
            <button type="button" className="btn btn-danger" onClick={() => void removeRow(viewRow.id).then(() => setModal(null))}>删除</button>
          </div>
        </Modal>
      )}

      {(modal === 'add' || modal === 'edit') && (
        <Modal title={modal === 'edit' ? '编辑问题' : '新建问题'} onClose={() => setModal(null)}>
          <div className="problems-form-compact">
            <div className="problems-form-row-3">
              <label className="problems-form-field">
                <span>问题产生时间</span>
                <DatePicker value={form.occurred_at} onChange={(occurred_at) => setForm({ ...form, occurred_at })} />
              </label>
              <label className="problems-form-field">
                <span>问题所在项目</span>
                <input className="input input-compact" value={form.project_name} onChange={(e) => setForm({ ...form, project_name: e.target.value })} />
              </label>
              <label className="problems-form-field">
                <span>问题分类</span>
                <select className="select" value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
                  <option value="">未分类</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            </div>
            <div className="problems-form-field">
              <span>问题描述</span>
              <DeferredQuizRichField
                content={form.description}
                placeholder="输入问题描述，可插入图片"
                minHeight={120}
                onChange={(description) => setForm({ ...form, description })}
              />
            </div>
            <div className="problems-form-row-2">
              <div className="problems-form-field">
                <span>处理措施</span>
                <DeferredQuizRichField
                  content={form.measures}
                  placeholder="填写后默认视为已关闭，可插入图片"
                  minHeight={96}
                  onChange={(measures) => setForm({ ...form, measures })}
                />
              </div>
              <div className="problems-form-field">
                <span>备注</span>
                <DeferredQuizRichField
                  content={form.remark}
                  placeholder="可填写金额或说明，可插入图片"
                  minHeight={96}
                  onChange={(remark) => setForm({ ...form, remark })}
                />
              </div>
            </div>
          </div>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={() => setModal(null)}>取消</button>
            {modal === 'edit' && form.id && (
              <button type="button" className="btn btn-danger" onClick={() => void removeRow(form.id!).then(() => setModal(null))}>删除</button>
            )}
            <button type="button" className="btn btn-primary" onClick={() => void saveForm()}>保存</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className={`modal-card ${wide ? 'modal-card-wide' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header modal-header-with-close">
          <span className="modal-title">{title}</span>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}
