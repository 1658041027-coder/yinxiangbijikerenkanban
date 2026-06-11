import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';

dayjs.locale('zh-cn');

const WEEK_LABELS = ['日', '一', '二', '三', '四', '五', '六'];
const MONTH_LABELS = Array.from({ length: 12 }, (_, i) => `${i + 1}月`);

export interface ChineseCalendarPanelProps {
  value: string;
  onPick: (value: string) => void;
  onClear?: () => void;
  showFooter?: boolean;
  /** 年份下拉范围：当前视图年份前后各多少年 */
  yearSpan?: number;
  onViewChange?: (cursor: dayjs.Dayjs) => void;
}

export function ChineseCalendarPanel({
  value,
  onPick,
  onClear,
  showFooter = true,
  yearSpan = 50,
  onViewChange,
}: ChineseCalendarPanelProps) {
  const selected = value && dayjs(value).isValid() ? dayjs(value) : null;
  const [cursor, setCursor] = useState((selected || dayjs()).startOf('month'));

  useEffect(() => {
    if (value && dayjs(value).isValid()) setCursor(dayjs(value).startOf('month'));
  }, [value]);

  const setCursorMonth = (next: dayjs.Dayjs) => {
    setCursor(next);
    onViewChange?.(next);
  };

  const cells = useMemo(() => {
    const start = cursor.startOf('month').startOf('week');
    return Array.from({ length: 42 }, (_, i) => start.add(i, 'day'));
  }, [cursor]);

  const years = useMemo(() => {
    const center = cursor.year();
    const start = center - yearSpan;
    const end = center + yearSpan;
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  }, [cursor.year(), yearSpan]);

  return (
    <div className="cn-date-picker-panel">
      <div className="cn-date-picker-header">
        <div className="cn-date-picker-title">
          <select
            className="cn-date-picker-select"
            value={cursor.month()}
            onChange={(e) => setCursorMonth(cursor.month(Number(e.target.value)))}
          >
            {MONTH_LABELS.map((label, index) => (
              <option key={label} value={index}>
                {label}
              </option>
            ))}
          </select>
          <select
            className="cn-date-picker-select year"
            value={cursor.year()}
            onChange={(e) => setCursorMonth(cursor.year(Number(e.target.value)))}
          >
            {years.map((year) => (
              <option key={year} value={year}>
                {year}年
              </option>
            ))}
          </select>
        </div>
        <div className="cn-date-picker-nav">
          <button type="button" className="cn-date-picker-nav-btn" title="上一月" onClick={() => setCursorMonth(cursor.subtract(1, 'month'))}>
            <ChevronUp size={16} />
          </button>
          <button type="button" className="cn-date-picker-nav-btn" title="下一月" onClick={() => setCursorMonth(cursor.add(1, 'month'))}>
            <ChevronDown size={16} />
          </button>
        </div>
      </div>

      <div className="cn-date-picker-week">
        {WEEK_LABELS.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>

      <div className="cn-date-picker-grid">
        {cells.map((d) => {
          const inMonth = d.month() === cursor.month();
          const isToday = d.isSame(dayjs(), 'day');
          const isSelected = selected?.isSame(d, 'day');
          const dateKey = d.format('YYYY-MM-DD');
          return (
            <button
              type="button"
              key={dateKey}
              className={`cn-date-picker-day ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''}`}
              data-outside={inMonth ? undefined : 'true'}
              onClick={() => onPick(dateKey)}
            >
              {d.date()}
            </button>
          );
        })}
      </div>

      {showFooter && (
        <div className="cn-date-picker-footer">
          {onClear && (
            <button type="button" className="cn-date-picker-footer-btn" onClick={onClear}>
              清除
            </button>
          )}
          <button
            type="button"
            className="cn-date-picker-footer-btn primary"
            onClick={() => {
              const today = dayjs().format('YYYY-MM-DD');
              onPick(today);
              setCursorMonth(dayjs().startOf('month'));
            }}
          >
            今天
          </button>
        </div>
      )}
    </div>
  );
}
