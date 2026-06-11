import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { FilePlus2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useDialog } from '@/components/AppDialog';
import { TableMarqueeCell } from '@/components/TableMarqueeCell';
import {
  QuizAnswerEditor,
  QuizOptionsEditor,
  buildQuizSavePayload,
  defaultOptionKey,
  defaultOptionsForType,
  formatQuizAnswerDisplay,
  formatQuizAnswerViewLines,
  needsQuizOptions,
  normalizeJudgeAnswer,
  parseQuizOptions,
  type QuizFormState,
} from '@/components/QuizQuestionFields';
import { DeferredQuizRichField, preloadQuizRichField } from '@/components/DeferredQuizRichField';
import { QuizHtmlContent } from '@/components/QuizHtmlContent';
import { isQuizHtmlEmpty, quizHtmlToPlainText } from '@/lib/quizHtml';

const TYPE_LABELS: Record<string, string> = {
  essay: '问答题',
  single: '单选题',
  multi: '多选题',
  judge: '判断题',
  blank: '填空题',
};

const EMPTY_FORM: QuizFormState = {
  category_id: '',
  q_type: 'single',
  stem: '',
  options_json: defaultOptionsForType('single'),
  answer: '',
};

export function QuizPage() {
  const [rows, setRows] = useState<Array<Record<string, string>>>([]);
  const [categories, setCategories] = useState<Array<Record<string, string>>>([]);
  const [catName, setCatName] = useState('');
  const [deleteCategoryId, setDeleteCategoryId] = useState('');
  const [keyword, setKeyword] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [form, setForm] = useState<QuizFormState>(EMPTY_FORM);
  const [questionModalOpen, setQuestionModalOpen] = useState(false);
  const [viewRow, setViewRow] = useState<Record<string, string> | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dialog = useDialog();

  const reload = async () => {
    const [qs, cats] = await Promise.all([api().quiz.list(), api().quiz.categories()]);
    setRows([...qs]);
    setCategories([...cats]);
  };

  useEffect(() => { void reload(); }, []);

  useEffect(() => {
    if (questionModalOpen) void preloadQuizRichField();
  }, [questionModalOpen]);

  const filteredRows = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return rows.filter((row) => {
      const optionText = parseQuizOptions(row.options_json || '[]')
        .map((opt) => quizHtmlToPlainText(opt.text))
        .join(' ');
      const text = [
        quizHtmlToPlainText(row.stem),
        row.answer,
        optionText,
        row.category_name,
      ].filter(Boolean).join(' ').toLowerCase();
      return (!q || text.includes(q))
        && (!typeFilter || row.q_type === typeFilter)
        && (!categoryFilter || row.category_id === categoryFilter);
    });
  }, [rows, keyword, typeFilter, categoryFilter]);

  const changeQType = (qType: string) => {
    setForm((prev) => ({
      ...prev,
      q_type: qType,
      answer: '',
      options_json: needsQuizOptions(qType) ? defaultOptionsForType(qType) : '[]',
    }));
  };

  const openNewQuestion = () => {
    setForm({
      ...EMPTY_FORM,
      category_id: categoryFilter || form.category_id,
      options_json: defaultOptionsForType('single'),
    });
    setQuestionModalOpen(true);
  };

  const loadForView = (row: Record<string, string>) => {
    setViewRow(row);
  };

  const loadForEdit = (row: Record<string, string>) => {
    const qType = row.q_type || 'single';
    let answer = row.answer || '';
    if (qType === 'judge') {
      const normalized = normalizeJudgeAnswer(answer);
      if (normalized) answer = normalized;
    }
    setForm({
      id: row.id,
      category_id: row.category_id || '',
      q_type: qType,
      stem: row.stem || '',
      options_json: row.options_json || defaultOptionsForType(qType),
      answer,
    });
    setQuestionModalOpen(true);
  };

  const closeQuestionModal = () => {
    setQuestionModalOpen(false);
    setForm({
      ...EMPTY_FORM,
      category_id: form.category_id,
      q_type: form.q_type,
      options_json: defaultOptionsForType(form.q_type),
    });
  };

  const clearListFilters = () => {
    setKeyword('');
    setTypeFilter('');
    setCategoryFilter('');
  };

  const saveQuestion = async () => {
    if (isQuizHtmlEmpty(form.stem)) {
      await dialog.alert('请先填写题干');
      return;
    }
    if (needsQuizOptions(form.q_type) && parseQuizOptions(form.options_json).length < 2) {
      await dialog.alert('单选题/多选题至少需要 2 个选项才能保存');
      return;
    }
    if (saving) return;

    setSaving(true);
    try {
      const payload = buildQuizSavePayload(form);
      await api().quiz.save(payload);
      clearListFilters();
      closeQuestionModal();
      await reload();
    } catch (err) {
      await dialog.alert(`保存失败：${err instanceof Error ? err.message : '未知错误'}`, '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const deleteQuestion = async (questionId?: string) => {
    const id = questionId || form.id;
    if (!id || deleting) return;
    if (!await dialog.confirm({
      title: '删除题目',
      message: '确定删除这道题目？此操作不可恢复。',
      confirmText: '删除',
      danger: true,
    })) return;

    setDeleting(true);
    try {
      await api().quiz.delete(id);
      if (form.id === id) closeQuestionModal();
      await reload();
    } catch (err) {
      await dialog.alert(`删除失败：${err instanceof Error ? err.message : '未知错误'}`, '删除失败');
    } finally {
      setDeleting(false);
    }
  };

  const deleteCategory = async () => {
    if (!deleteCategoryId) return;
    const cat = categories.find((c) => c.id === deleteCategoryId);
    if (!cat) return;
    if (!await dialog.confirm({
      title: '删除题库分类',
      message: `确定删除分类「${cat.name}」？该分类下的题目将变为未分类。`,
      confirmText: '删除',
      danger: true,
    })) return;
    await api().quiz.deleteCategory(deleteCategoryId);
    if (form.category_id === deleteCategoryId) {
      setForm((prev) => ({ ...prev, category_id: '' }));
    }
    if (categoryFilter === deleteCategoryId) {
      setCategoryFilter('');
    }
    setDeleteCategoryId('');
    await reload();
  };

  return (
    <div className="card">
      <div className="card-header">题库</div>
      <div className="card-body">
        <div className="quiz-category-row">
          <input
            className="input"
            placeholder="新题库分类"
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && catName.trim()) {
                e.preventDefault();
                void (async () => {
                  await api().quiz.createCategory(catName.trim());
                  setCatName('');
                  await reload();
                })();
              }
            }}
          />
          <button
            type="button"
            className="btn"
            onClick={async () => {
              if (!catName.trim()) return;
              await api().quiz.createCategory(catName.trim());
              setCatName('');
              await reload();
            }}
          >
            添加分类
          </button>
          <select
            className="select"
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

        <div className="quiz-toolbar">
          <button type="button" className="btn btn-primary" onClick={openNewQuestion}>
            <FilePlus2 size={16} />
            新建题目
          </button>
        </div>

        <div className="quiz-filter">
          <input className="input" placeholder="搜索题干、答案、选项…" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
          <select className="select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
            <option value="">全部题型</option>
            {Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <select className="select" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="">全部分类</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>

        <div className="table-wrap quiz-table-wrap" style={{ marginTop: 16 }}>
          <table className="data-table quiz-table">
            <thead>
              <tr>
                <th className="col-category">分类</th>
                <th className="col-type">题型</th>
                <th className="col-stem">题干</th>
                <th className="col-answer">答案</th>
                <th className="col-actions">操作</th>
              </tr>
            </thead>
            <tbody>
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
                    {rows.length === 0 ? '暂无题目，请点击「新建题目」录入' : '没有符合筛选条件的题目'}
                  </td>
                </tr>
              ) : filteredRows.map((r) => (
                <tr
                  key={r.id}
                  className="quiz-table-row quiz-table-row-clickable"
                  onClick={() => loadForView(r)}
                >
                  <td className="col-category">
                    <TableMarqueeCell
                      value={r.category_name || categories.find((c) => c.id === r.category_id)?.name || '未分类'}
                      autoScroll
                    />
                  </td>
                  <td className="col-type">
                    <TableMarqueeCell value={TYPE_LABELS[r.q_type] || r.q_type} autoScroll />
                  </td>
                  <td className="col-stem">
                    <TableMarqueeCell value={quizHtmlToPlainText(r.stem)} autoScroll />
                  </td>
                  <td className="col-answer">
                    <TableMarqueeCell
                      value={formatQuizAnswerDisplay(r.q_type, r.answer || '', r.options_json)}
                      autoScroll
                    />
                  </td>
                  <td className="col-actions" onClick={(e) => e.stopPropagation()}>
                    <div className="quiz-table-actions">
                      <button type="button" className="btn" onClick={() => loadForView(r)}>查看</button>
                      <button type="button" className="btn" onClick={() => loadForEdit(r)}>编辑</button>
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={deleting}
                        onClick={() => void deleteQuestion(r.id)}
                      >
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {viewRow && (
        <QuizQuestionModal
          title="查看题目"
          onClose={() => setViewRow(null)}
          footer={(
            <>
              <button type="button" className="btn" onClick={() => setViewRow(null)}>关闭</button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const row = viewRow;
                  setViewRow(null);
                  loadForEdit(row);
                }}
              >
                编辑
              </button>
            </>
          )}
        >
          <QuizQuestionViewBody row={viewRow} categories={categories} />
        </QuizQuestionModal>
      )}

      {questionModalOpen && (
        <QuizQuestionModal
          title={form.id ? '编辑题目' : '新建题目'}
          onClose={closeQuestionModal}
          footer={(
            <>
              <button type="button" className="btn" disabled={saving || deleting} onClick={closeQuestionModal}>
                取消
              </button>
              {form.id ? (
                <button
                  type="button"
                  className="btn btn-danger"
                  disabled={saving || deleting}
                  onClick={() => void deleteQuestion()}
                >
                  {deleting ? '删除中…' : '删除'}
                </button>
              ) : null}
              <button type="submit" className="btn btn-primary" disabled={saving} form="quiz-question-form">
                {saving ? '保存中…' : form.id ? '更新题目' : '保存题目'}
              </button>
            </>
          )}
        >
          <p className="quiz-modal-tip">可拖动窗口右下角调整大小</p>
          <form id="quiz-question-form" className="quiz-question-form grid-2" onSubmit={(e) => {
            e.preventDefault();
            void saveQuestion();
          }}>
            <label className="form-row">
              <span>分类</span>
              <select className="select" value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
                <option value="">未分类</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="form-row">
              <span>题型</span>
              <select className="select" value={form.q_type} onChange={(e) => changeQType(e.target.value)}>
                {Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <div className="form-row quiz-form-stem" style={{ gridColumn: '1 / -1' }}>
              <span>题干</span>
              <DeferredQuizRichField
                content={form.stem}
                placeholder="输入题干文字，或插入图片"
                minHeight={140}
                onChange={(stem) => setForm({ ...form, stem })}
              />
            </div>

            {needsQuizOptions(form.q_type) && (
              <QuizOptionsEditor
                optionsJson={form.options_json}
                qType={form.q_type}
                answer={form.answer}
                onChange={(optionsJson) => setForm((prev) => ({ ...prev, options_json: optionsJson }))}
                onAnswerChange={(answer) => setForm((prev) => ({ ...prev, answer }))}
              />
            )}

            <div className="form-row quiz-form-section" style={{ gridColumn: '1 / -1' }}>
              <span>答案</span>
              <QuizAnswerEditor
                qType={form.q_type}
                optionsJson={form.options_json}
                answer={form.answer}
                onChange={(answer) => setForm({ ...form, answer })}
              />
            </div>
          </form>
        </QuizQuestionModal>
      )}
    </div>
  );
}

function QuizQuestionViewBody({
  row,
  categories,
}: {
  row: Record<string, string>;
  categories: Array<Record<string, string>>;
}) {
  const qType = row.q_type || 'single';
  const categoryName = row.category_name
    || categories.find((c) => c.id === row.category_id)?.name
    || '未分类';
  const options = parseQuizOptions(row.options_json || '[]');
  const answerLines = formatQuizAnswerViewLines(qType, row.answer || '', row.options_json);

  return (
    <div className="quiz-view-body">
      <div className="quiz-view-grid">
        <div className="quiz-view-field">
          <span className="quiz-view-label">分类</span>
          <div className="quiz-view-value">{categoryName}</div>
        </div>
        <div className="quiz-view-field">
          <span className="quiz-view-label">题型</span>
          <div className="quiz-view-value">{TYPE_LABELS[qType] || qType}</div>
        </div>
      </div>
      <div className="quiz-view-field quiz-view-field-full">
        <span className="quiz-view-label">题干</span>
        <QuizHtmlContent html={row.stem} className="quiz-view-value quiz-view-text" />
      </div>
      {needsQuizOptions(qType) && options.length > 0 ? (
        <div className="quiz-view-field quiz-view-field-full">
          <span className="quiz-view-label">选项</span>
          <ul className="quiz-view-options quiz-view-options-rich">
            {options.map((opt, index) => (
              <li key={`${opt.key}-${index}`}>
                <strong>{opt.key || defaultOptionKey(index)}.</strong>
                <QuizHtmlContent html={opt.text} className="quiz-view-option-body" emptyPlaceholder="（空）" />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="quiz-view-field quiz-view-field-full">
        <span className="quiz-view-label">答案</span>
        {qType === 'multi' || qType === 'blank' ? (
          answerLines.length > 0 ? (
            <ul className="quiz-view-options quiz-view-answer-lines">
              {answerLines.map((line, index) => (
                <li key={`${index}-${line.slice(0, 12)}`}>{line}</li>
              ))}
            </ul>
          ) : (
            <div className="quiz-view-value quiz-view-text">—</div>
          )
        ) : (
          <div className="quiz-view-value quiz-view-text">{answerLines[0] || '—'}</div>
        )}
      </div>
    </div>
  );
}

function QuizQuestionModal({
  title,
  children,
  footer,
  onClose,
}: {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="modal-overlay quiz-question-modal-overlay">
      <div
        className="modal-card modal-card-resizable-quiz"
        role="dialog"
        aria-modal="true"
        aria-labelledby="quiz-question-modal-title"
      >
        <div className="modal-header modal-header-with-close">
          <span id="quiz-question-modal-title" className="modal-title">{title}</span>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="关闭">×</button>
        </div>
        <div className="modal-body quiz-question-modal-body">{children}</div>
        <div className="modal-footer quiz-question-modal-footer">{footer}</div>
      </div>
    </div>
  );
}
