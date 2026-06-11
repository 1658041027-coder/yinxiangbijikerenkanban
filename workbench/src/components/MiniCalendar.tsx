import dayjs from 'dayjs';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChineseCalendarPanel } from '@/components/ChineseCalendarPanel';
import { formatLunarLabel } from '@/lib/lunar';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

export function MiniCalendar({
  selectedDate,
  onSelectDate,
  markedDates,
}: {
  selectedDate: string;
  onSelectDate: (date: string) => void;
  /** 该日有记录时，在日期下方显示小点 */
  markedDates?: ReadonlySet<string>;
}) {
  const selected = dayjs(selectedDate);
  const [cursor, setCursor] = useState(selected.startOf('month'));
  const [jumpOpen, setJumpOpen] = useState(false);
  const jumpRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCursor(dayjs(selectedDate).startOf('month'));
  }, [selectedDate]);

  useEffect(() => {
    if (!jumpOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (!jumpRef.current?.contains(e.target as Node)) setJumpOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [jumpOpen]);

  const cells = useMemo(() => {
    const start = cursor.startOf('month').startOf('week');
    return Array.from({ length: 42 }, (_, i) => start.add(i, 'day'));
  }, [cursor]);

  const pickDate = (dateKey: string) => {
    onSelectDate(dateKey);
    setCursor(dayjs(dateKey).startOf('month'));
    setJumpOpen(false);
  };

  return (
    <div className="mini-calendar">
      <div className="calendar-toolbar">
        <button type="button" className="btn btn-sm" onClick={() => setCursor((c) => c.subtract(1, 'month'))}>
          <ChevronLeft size={16} />
        </button>

        <div className="calendar-month-wrap" ref={jumpRef}>
          <button
            type="button"
            className="calendar-month-label calendar-month-label-btn"
            aria-expanded={jumpOpen}
            title="选择年月日期"
            onClick={() => setJumpOpen((v) => !v)}
          >
            <span>{cursor.format('YYYY年M月')}</span>
            <ChevronDown size={14} className={jumpOpen ? 'open' : ''} />
          </button>
          {jumpOpen && (
            <div className="mini-calendar-jump-popover">
              <ChineseCalendarPanel
                value={selectedDate}
                yearSpan={80}
                onViewChange={(next) => setCursor(next.startOf('month'))}
                onPick={pickDate}
                onClear={() => pickDate(dayjs().format('YYYY-MM-DD'))}
              />
            </div>
          )}
        </div>

        <button type="button" className="btn btn-sm" onClick={() => setCursor((c) => c.add(1, 'month'))}>
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="calendar calendar-with-lunar">
        {WEEK.map((w) => (
          <div key={w} className="day-name">
            {w}
          </div>
        ))}
        {cells.map((d) => {
          const inMonth = d.month() === cursor.month();
          const isToday = d.isSame(dayjs(), 'day');
          const isSelected = d.isSame(selected, 'day');
          const dateKey = d.format('YYYY-MM-DD');
          const lunar = formatLunarLabel(dateKey);
          const hasRecords = markedDates?.has(dateKey) ?? false;
          return (
            <button
              type="button"
              key={dateKey}
              className={`day day-lunar ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''} ${hasRecords ? 'has-records' : ''}`}
              style={{ opacity: inMonth ? 1 : 0.35 }}
              onClick={() => pickDate(dateKey)}
              title={hasRecords ? '该日有记录' : undefined}
            >
              <span className="day-num">{d.date()}</span>
              <span className="day-lunar-text">{lunar}</span>
              {hasRecords ? <span className="day-record-dot" aria-hidden /> : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}
