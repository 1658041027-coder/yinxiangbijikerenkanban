import { Solar } from 'lunar-javascript';

/** 完整农历，如：二〇二六年四月廿九 */
export function formatLunarFull(date: Date | string) {
  const d = typeof date === 'string' ? new Date(`${date}T12:00:00`) : date;
  const solar = Solar.fromDate(d);
  return solar.getLunar().toString();
}

/** 简短农历，用于日历格：廿九 / 初一 */
export function formatLunarShort(date: Date | string) {
  const d = typeof date === 'string' ? new Date(`${date}T12:00:00`) : date;
  const lunar = Solar.fromDate(d).getLunar();
  const day = lunar.getDayInChinese();
  return day === '初一' ? `${lunar.getMonthInChinese()}月` : day;
}

/** 节日/节气优先显示 */
export function formatLunarLabel(date: Date | string) {
  const d = typeof date === 'string' ? new Date(`${date}T12:00:00`) : date;
  const lunar = Solar.fromDate(d).getLunar();
  const jq = lunar.getJieQi();
  if (jq) return jq;
  const festivals = lunar.getFestivals();
  if (festivals.length) return festivals[0];
  return formatLunarShort(date);
}
