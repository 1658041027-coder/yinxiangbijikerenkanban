import { quizHtmlToPlainText } from '@/lib/quizHtml';
import { DeferredQuizRichField } from '@/components/DeferredQuizRichField';
import { QuizHtmlContent } from '@/components/QuizHtmlContent';

export type QuizFormState = {
  id?: string;
  category_id: string;
  q_type: string;
  stem: string;
  options_json: string;
  answer: string;
};

export type QuizOption = { key: string; text: string };

const DEFAULT_OPTIONS_JSON = JSON.stringify(
  ['A', 'B', 'C', 'D'].map((key) => ({ key, text: '' })),
);

export function needsQuizOptions(qType: string) {
  return qType === 'single' || qType === 'multi';
}

export function defaultOptionsForType(qType: string) {
  return needsQuizOptions(qType) ? DEFAULT_OPTIONS_JSON : '[]';
}

/** 提交给后端的题目字段（仅字符串，避免 undefined 导致 IPC 异常） */
export function buildQuizSavePayload(form: QuizFormState): Record<string, string> {
  const payload: Record<string, string> = {
    category_id: form.category_id || '',
    q_type: form.q_type,
    stem: form.stem.trim(),
    options_json: needsQuizOptions(form.q_type) ? form.options_json : '[]',
    answer: form.answer ?? '',
  };
  if (form.id) payload.id = form.id;
  return payload;
}

export function defaultOptionKey(index: number): string {
  return String.fromCharCode(65 + (index % 26));
}

function nextDefaultOptionKey(options: QuizOption[]): string {
  const used = new Set(options.map((o) => o.key.trim().toUpperCase()).filter(Boolean));
  for (let i = 0; i < 26; i++) {
    const key = defaultOptionKey(i);
    if (!used.has(key)) return key;
  }
  return String(options.length + 1);
}

function normalizeOptionKey(key: string, index: number): string {
  const trimmed = key.trim();
  return trimmed || defaultOptionKey(index);
}

/** 兼容旧版 string[] 与新格式 { key, text }[] */
export function parseQuizOptions(json: string): QuizOption[] {
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item, index) => {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const record = item as Record<string, unknown>;
        const key = String(record.key ?? record.label ?? '').trim();
        const text = String(record.text ?? record.value ?? record.content ?? '');
        return { key: key || defaultOptionKey(index), text };
      }
      return { key: defaultOptionKey(index), text: String(item ?? '') };
    });
  } catch {
    return [];
  }
}

export function serializeQuizOptions(options: QuizOption[]) {
  return JSON.stringify(
    options.map((opt, index) => ({
      key: normalizeOptionKey(opt.key, index),
      text: opt.text ?? '',
    })),
  );
}

function optionKeyMatches(a: string, b: string) {
  return a.trim().toUpperCase() === b.trim().toUpperCase();
}

const JUDGE_CORRECT = '√';
const JUDGE_WRONG = '×';

export function normalizeJudgeAnswer(answer: string): typeof JUDGE_CORRECT | typeof JUDGE_WRONG | '' {
  const value = answer.trim();
  if (value === JUDGE_CORRECT || value === '对' || value === '正确') return JUDGE_CORRECT;
  if (value === JUDGE_WRONG || value === '错' || value === '错误') return JUDGE_WRONG;
  return '';
}

function parseMultiAnswer(answer: string): string[] {
  return answer
    .split(/[,，、\s]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** 删除选项后，从答案中移除对应编号 */
export function remapQuizAnswerAfterOptionRemove(
  answer: string,
  qType: string,
  removedKey: string,
): string {
  if (!removedKey.trim()) return answer;
  if (qType === 'single') {
    return optionKeyMatches(answer, removedKey) ? '' : answer;
  }
  if (qType === 'multi') {
    return parseMultiAnswer(answer)
      .filter((key) => !optionKeyMatches(key, removedKey))
      .join(',');
  }
  return answer;
}

/** 修改选项编号后，同步更新已选答案 */
export function remapQuizAnswerAfterKeyChange(
  answer: string,
  qType: string,
  oldKey: string,
  newKey: string,
): string {
  const nextKey = newKey.trim();
  if (!oldKey.trim() || !nextKey || optionKeyMatches(oldKey, nextKey)) return answer;

  if (qType === 'single') {
    return optionKeyMatches(answer, oldKey) ? nextKey : answer;
  }
  if (qType === 'multi') {
    return parseMultiAnswer(answer)
      .map((key) => (optionKeyMatches(key, oldKey) ? nextKey : key))
      .join(',');
  }
  return answer;
}

type OptionsEditorProps = {
  optionsJson: string;
  onChange: (optionsJson: string) => void;
  qType?: string;
  answer?: string;
  onAnswerChange?: (answer: string) => void;
};

export function QuizOptionsEditor({
  optionsJson,
  onChange,
  qType,
  answer = '',
  onAnswerChange,
}: OptionsEditorProps) {
  const options = parseQuizOptions(optionsJson);

  const commitOptions = (next: QuizOption[]) => {
    onChange(serializeQuizOptions(next));
  };

  const updateOptionText = (index: number, text: string) => {
    const next = [...options];
    next[index] = { ...next[index], text };
    commitOptions(next);
  };

  const updateOptionKey = (index: number, key: string) => {
    const oldKey = options[index]?.key ?? '';
    const next = [...options];
    next[index] = { ...next[index], key };
    commitOptions(next);
    if (onAnswerChange && qType && (qType === 'single' || qType === 'multi')) {
      onAnswerChange(remapQuizAnswerAfterKeyChange(answer, qType, oldKey, key));
    }
  };

  const addOption = () => {
    commitOptions([...options, { key: nextDefaultOptionKey(options), text: '' }]);
  };

  const removeOption = (index: number) => {
    const removedKey = options[index]?.key ?? '';
    const next = options.filter((_, i) => i !== index);
    commitOptions(next);
    if (!onAnswerChange || !qType) return;
    if (next.length === 0) {
      onAnswerChange('');
      return;
    }
    if (qType === 'single' || qType === 'multi') {
      onAnswerChange(remapQuizAnswerAfterOptionRemove(answer, qType, removedKey));
    }
  };

  return (
    <div className="quiz-options-editor" style={{ gridColumn: '1 / -1' }}>
      <span className="quiz-field-label">选项</span>
      <div className="quiz-options-list">
        {options.map((opt, index) => (
          <div key={`opt-${index}`} className="quiz-option-row">
            <input
              className="input quiz-option-key-input"
              value={opt.key}
              placeholder={defaultOptionKey(index)}
              maxLength={12}
              aria-label={`选项 ${index + 1} 编号`}
              onChange={(e) => updateOptionKey(index, e.target.value)}
            />
            <div className="quiz-option-rich-wrap">
              <DeferredQuizRichField
                content={opt.text}
                placeholder={`选项 ${opt.key || defaultOptionKey(index)} 内容，可插入图片`}
                minHeight={88}
                onChange={(text) => updateOptionText(index, text)}
              />
            </div>
            <button
              type="button"
              className="btn quiz-option-delete"
              onClick={() => removeOption(index)}
              title="删除选项"
            >
              删除
            </button>
          </div>
        ))}
      </div>
      <button type="button" className="btn" onClick={addOption}>添加选项</button>
    </div>
  );
}

type AnswerEditorProps = {
  qType: string;
  optionsJson: string;
  answer: string;
  onChange: (answer: string) => void;
};

export function QuizAnswerEditor({ qType, optionsJson, answer, onChange }: AnswerEditorProps) {
  const options = parseQuizOptions(optionsJson);

  if (qType === 'single') {
    if (options.length === 0) {
      return <p className="quiz-field-hint">请先添加选项，再选择正确答案。</p>;
    }
    return (
      <div className="quiz-answer-choices" role="radiogroup" aria-label="正确答案">
        {options.map((opt, index) => {
          const key = normalizeOptionKey(opt.key, index);
          return (
            <label key={`${key}-${index}`} className="quiz-choice">
              <input
                type="radio"
                name="quiz-single-answer"
                checked={optionKeyMatches(answer, key)}
                onChange={() => onChange(key)}
              />
              <span className="quiz-choice-key">{key}</span>
              <QuizHtmlContent html={opt.text || key} className="quiz-choice-text" emptyPlaceholder={key} />
            </label>
          );
        })}
      </div>
    );
  }

  if (qType === 'multi') {
    const selected = parseMultiAnswer(answer);
    if (options.length === 0) {
      return <p className="quiz-field-hint">请先添加选项，再勾选正确答案。</p>;
    }
    const isSelected = (key: string) => selected.some((part) => optionKeyMatches(part, key));
    const toggle = (key: string) => {
      const next = isSelected(key)
        ? selected.filter((part) => !optionKeyMatches(part, key))
        : [...selected, key];
      onChange(
        options
          .map((opt, index) => normalizeOptionKey(opt.key, index))
          .filter((k) => next.some((part) => optionKeyMatches(part, k)))
          .join(','),
      );
    };
    return (
      <div className="quiz-answer-choices" role="group" aria-label="正确答案（可多选）">
        {options.map((opt, index) => {
          const key = normalizeOptionKey(opt.key, index);
          return (
            <label key={`${key}-${index}`} className="quiz-choice">
              <input
                type="checkbox"
                checked={isSelected(key)}
                onChange={() => toggle(key)}
              />
              <span className="quiz-choice-key">{key}</span>
              <QuizHtmlContent html={opt.text || key} className="quiz-choice-text" emptyPlaceholder={key} />
            </label>
          );
        })}
      </div>
    );
  }

  if (qType === 'judge') {
    const selected = normalizeJudgeAnswer(answer);
    return (
      <div className="quiz-answer-choices quiz-judge-choices" role="radiogroup" aria-label="判断结果">
        {[JUDGE_CORRECT, JUDGE_WRONG].map((value) => (
          <label key={value} className="quiz-choice quiz-judge-choice">
            <input
              type="radio"
              name="quiz-judge-answer"
              checked={selected === value}
              onChange={() => onChange(value)}
            />
            <span className="quiz-judge-symbol" aria-hidden>{value}</span>
          </label>
        ))}
      </div>
    );
  }

  if (qType === 'blank') {
    return (
      <>
        <textarea
          className="textarea"
          value={answer}
          placeholder="多个空的答案用 | 分隔，例如：北京|中国"
          onChange={(e) => onChange(e.target.value)}
        />
        <p className="quiz-field-hint">按空位顺序填写，多空答案之间用竖线 | 分隔。</p>
      </>
    );
  }

  return (
    <textarea
      className="textarea"
      value={answer}
      placeholder="请输入参考答案或要点…"
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

export function formatQuizAnswerDisplay(qType: string, answer: string, optionsJson?: string) {
  if (!answer) return '';
  if (qType === 'single' || qType === 'multi') {
    const options = parseQuizOptions(optionsJson || '[]');
    const parts = qType === 'multi' ? parseMultiAnswer(answer) : [answer.trim()];
    return parts
      .map((part) => formatQuizAnswerPart(part, options))
      .join(qType === 'multi' ? '；' : '');
  }
  if (qType === 'blank') {
    return answer.split('|').map((part, i) => `空${i + 1}：${part.trim()}`).join('；');
  }
  if (qType === 'judge') {
    const normalized = normalizeJudgeAnswer(answer);
    return normalized || answer;
  }
  return answer;
}

function formatQuizAnswerPart(part: string, options: QuizOption[]) {
  const match = options
    .map((item, index) => ({ item, key: normalizeOptionKey(item.key, index) }))
    .find(({ key }) => optionKeyMatches(part, key));
  if (match?.item.text) {
    const label = quizHtmlToPlainText(match.item.text) || '（图片）';
    return `${match.key}. ${label}`;
  }
  return part;
}

/** 查看题目时按行展示答案（多选/填空等一行一项） */
export function formatQuizAnswerViewLines(qType: string, answer: string, optionsJson?: string): string[] {
  if (!answer.trim()) return [];
  if (qType === 'single' || qType === 'multi') {
    const options = parseQuizOptions(optionsJson || '[]');
    const parts = qType === 'multi' ? parseMultiAnswer(answer) : [answer.trim()];
    return parts.map((part) => formatQuizAnswerPart(part, options));
  }
  if (qType === 'blank') {
    return answer.split('|').map((part, i) => `空${i + 1}：${part.trim()}`);
  }
  const text = formatQuizAnswerDisplay(qType, answer, optionsJson);
  return text ? [text] : [];
}
