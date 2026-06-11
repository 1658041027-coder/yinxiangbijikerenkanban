import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';

dayjs.locale('zh-cn');

export function formatDateTime(v?: string) {
  if (!v) return '-';
  return dayjs(v).format('YYYY-MM-DD HH:mm');
}

export function formatDate(v?: string) {
  if (!v) return '-';
  return dayjs(v).format('YYYY-MM-DD');
}

export function formatDateCn(v?: string) {
  if (!v) return '';
  const d = dayjs(v);
  return d.isValid() ? d.format('YYYY年MM月DD日') : v;
}

export function formatDateTimeCn(v?: string) {
  if (!v) return '';
  const d = dayjs(v);
  return d.isValid() ? d.format('YYYY年MM月DD日 HH:mm') : v;
}

export function toDateValue(v?: string) {
  if (!v) return '';
  const d = dayjs(v);
  return d.isValid() ? d.format('YYYY-MM-DD') : '';
}

export function toDateTimeValue(v?: string) {
  if (!v) return '';
  const d = dayjs(v);
  return d.isValid() ? d.format('YYYY-MM-DDTHH:mm') : '';
}

export function nowLocalInput() {
  return dayjs().format('YYYY-MM-DDTHH:mm');
}

export function todayDateInput() {
  return dayjs().format('YYYY-MM-DD');
}

/** 判断日期时间是否落在指定自然日（YYYY-MM-DD） */
export function isOnCalendarDay(value: string | undefined, dayYmd: string) {
  if (!value || !dayYmd) return false;
  const d = dayjs(value);
  return d.isValid() && d.format('YYYY-MM-DD') === dayYmd;
}

export function weekdayLabel(v?: string) {
  if (!v) return '';
  const map = ['日', '一', '二', '三', '四', '五', '六'];
  return `星期${map[dayjs(v).day()]}`;
}

export function cnDateLine(v?: string) {
  const d = v ? dayjs(v) : dayjs();
  return `${d.format('YYYY年MM月DD日')} ${weekdayLabel(d.toISOString())} ${d.format('HH:mm')}`;
}
