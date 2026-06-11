import { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_WELCOME_LINES,
  loadWelcomeLines,
  parseWelcomeLines,
  saveWelcomeLines,
  welcomeLinesToText,
} from '@/lib/welcomeMessage';

export function DashboardWelcomeTicker() {
  const [lines, setLines] = useState(loadWelcomeLines);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(() => welcomeLinesToText(lines));

  useEffect(() => {
    if (!editing) setDraft(welcomeLinesToText(lines));
  }, [lines, editing]);

  const scrollText = useMemo(() => {
    const items = lines.length ? lines : DEFAULT_WELCOME_LINES;
    return items.join('　　　');
  }, [lines]);

  const save = () => {
    const next = saveWelcomeLines(parseWelcomeLines(draft));
    setLines(next);
    setEditing(false);
  };

  const cancel = () => {
    setDraft(welcomeLinesToText(lines));
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="dashboard-welcome dashboard-welcome--edit">
        <label className="dashboard-welcome-label">欢迎语（每行一条，也可用 | 分隔）</label>
        <textarea
          className="input dashboard-welcome-textarea"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={3}
          placeholder={welcomeLinesToText(DEFAULT_WELCOME_LINES)}
          autoFocus
        />
        <div className="dashboard-welcome-actions">
          <button type="button" className="btn btn-sm btn-primary" onClick={save}>
            保存
          </button>
          <button type="button" className="btn btn-sm" onClick={cancel}>
            取消
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-welcome">
      <div
        className="dashboard-welcome-scroll"
        role="marquee"
        aria-live="polite"
        title="点击编辑欢迎语"
        onClick={() => setEditing(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setEditing(true);
          }
        }}
        tabIndex={0}
      >
        <div className="dashboard-welcome-track">
          <span className="dashboard-welcome-text">{scrollText}</span>
          <span className="dashboard-welcome-text" aria-hidden>
            {scrollText}
          </span>
        </div>
      </div>
    </div>
  );
}
