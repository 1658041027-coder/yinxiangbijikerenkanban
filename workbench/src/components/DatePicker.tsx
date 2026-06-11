import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import { useEffect, useLayoutEffect, useRef, useState, type MouseEventHandler } from 'react';
import { createPortal } from 'react-dom';
import { ChineseCalendarPanel } from '@/components/ChineseCalendarPanel';
import { formatDateCn, formatDateTimeCn, todayDateInput } from '@/lib/date';

dayjs.locale('zh-cn');

const DROPDOWN_EST_HEIGHT = 340;

type DatePickerPlacement = 'bottom' | 'top' | 'auto';

interface DatePickerProps {
  value: string;
  onChange: (value: string) => void;
  onClick?: MouseEventHandler<HTMLDivElement>;
  placeholder?: string;
  className?: string;
  /** 日历弹出方向；表格内建议 top 或 auto */
  placement?: DatePickerPlacement;
}

type DropdownCoords = {
  left: number;
  top?: number;
  bottom?: number;
  openUp: boolean;
};

interface DateTimePickerProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  placement?: DatePickerPlacement;
}

function resolveOpenUp(rect: DOMRect, placement: DatePickerPlacement) {
  if (placement === 'top') return true;
  if (placement === 'bottom') return false;
  const spaceBelow = window.innerHeight - rect.bottom;
  const spaceAbove = rect.top;
  return spaceBelow < DROPDOWN_EST_HEIGHT && spaceAbove > spaceBelow;
}

function calcDropdownCoords(trigger: HTMLElement, placement: DatePickerPlacement): DropdownCoords {
  const rect = trigger.getBoundingClientRect();
  const openUp = resolveOpenUp(rect, placement);
  const panelWidth = 300;
  let left = rect.left;
  if (left + panelWidth > window.innerWidth - 8) {
    left = Math.max(8, window.innerWidth - panelWidth - 8);
  }
  if (openUp) {
    return { left, bottom: window.innerHeight - rect.top + 6, openUp: true };
  }
  return { left, top: rect.bottom + 6, openUp: false };
}

export function DatePicker({
  value,
  onChange,
  onClick,
  placeholder = '年/月/日',
  className = '',
  placement = 'auto',
}: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<DropdownCoords | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !wrapRef.current) {
      setCoords(null);
      return;
    }
    setCoords(calcDropdownCoords(wrapRef.current, placement));
  }, [open, placement]);

  useEffect(() => {
    if (!open) return;
    const update = () => {
      if (wrapRef.current) setCoords(calcDropdownCoords(wrapRef.current, placement));
    };
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, placement]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || dropdownRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const dropdown =
    open && coords
      ? createPortal(
          <div
            ref={dropdownRef}
            className={`date-picker-dropdown date-picker-dropdown--portal ${coords.openUp ? 'placement-top' : 'placement-bottom'}`}
            style={{
              position: 'fixed',
              left: coords.left,
              top: coords.top,
              bottom: coords.bottom,
              zIndex: 10000,
            }}
          >
            <ChineseCalendarPanel
              value={value}
              onPick={(next) => {
                onChange(next);
                setOpen(false);
              }}
              onClear={() => {
                onChange('');
                setOpen(false);
              }}
            />
          </div>,
          document.body,
        )
      : null;

  return (
    <div className={`date-field ${className}`.trim()} ref={wrapRef} onClick={onClick}>
      <button type="button" className="date-field-trigger" onClick={() => setOpen((v) => !v)}>
        <span className={`date-field-display ${value ? '' : 'placeholder'}`}>{value ? formatDateCn(value) : placeholder}</span>
        <span className="date-field-icon" aria-hidden>
          📅
        </span>
      </button>
      {dropdown}
    </div>
  );
}

export function DateTimePicker({
  value,
  onChange,
  placeholder = '年/月/日 时:分',
  className = '',
  placement = 'auto',
}: DateTimePickerProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<DropdownCoords | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const datePart = value?.slice(0, 10) || '';
  const timePart = value?.includes('T') ? value.slice(11, 16) : '09:00';

  useLayoutEffect(() => {
    if (!open || !wrapRef.current) {
      setCoords(null);
      return;
    }
    setCoords(calcDropdownCoords(wrapRef.current, placement));
  }, [open, placement]);

  useEffect(() => {
    if (!open) return;
    const update = () => {
      if (wrapRef.current) setCoords(calcDropdownCoords(wrapRef.current, placement));
    };
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open, placement]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target) || dropdownRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const setDate = (date: string) => {
    const d = date || todayDateInput();
    onChange(`${d}T${timePart || '09:00'}`);
  };

  const setTime = (time: string) => {
    const d = datePart || todayDateInput();
    onChange(`${d}T${time}`);
  };

  const dropdown =
    open && coords
      ? createPortal(
          <div
            ref={dropdownRef}
            className={`date-picker-dropdown date-picker-dropdown--portal ${coords.openUp ? 'placement-top' : 'placement-bottom'}`}
            style={{
              position: 'fixed',
              left: coords.left,
              top: coords.top,
              bottom: coords.bottom,
              zIndex: 10000,
            }}
          >
            <ChineseCalendarPanel value={datePart} onPick={setDate} onClear={() => onChange('')} />
            <div className="date-picker-time">
              <span>时间</span>
              <select className="select date-picker-time-select" value={timePart.split(':')[0] || '09'} onChange={(e) => setTime(`${e.target.value}:${timePart.split(':')[1] || '00'}`)}>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={String(h).padStart(2, '0')}>
                    {h} 时
                  </option>
                ))}
              </select>
              <select className="select date-picker-time-select" value={timePart.split(':')[1] || '00'} onChange={(e) => setTime(`${timePart.split(':')[0] || '09'}:${e.target.value}`)}>
                {Array.from({ length: 60 }, (_, m) => (
                  <option key={m} value={String(m).padStart(2, '0')}>
                    {m} 分
                  </option>
                ))}
              </select>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className={`date-field ${className}`.trim()} ref={wrapRef}>
      <button type="button" className="date-field-trigger" onClick={() => setOpen((v) => !v)}>
        <span className={`date-field-display ${value ? '' : 'placeholder'}`}>
          {value ? formatDateTimeCn(value) : placeholder}
        </span>
        <span className="date-field-icon" aria-hidden>
          📅
        </span>
      </button>
      {dropdown}
    </div>
  );
}
