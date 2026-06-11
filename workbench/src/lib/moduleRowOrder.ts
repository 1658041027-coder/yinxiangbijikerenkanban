/** 台账行排序：优先 sort_order，兼容旧版 unshift 导入（同时间戳批次需反转） */
export function sortModuleRows<T extends { id?: string; sort_order?: string | number; created_at?: string }>(
  rows: T[],
): T[] {
  const list = [...rows];
  if (list.length <= 1) return list;

  const sortNum = (r: T) => {
    const n = Number(r.sort_order);
    return Number.isFinite(n) ? n : 0;
  };
  const maxSort = Math.max(...list.map(sortNum));
  const allZero = list.every((r) => sortNum(r) === 0);
  const allSameTs = list.every((r) => r.created_at === list[0].created_at);

  if (allZero && allSameTs) {
    list.reverse();
    return list;
  }

  return list.sort(
    (a, b) =>
      sortNum(a) - sortNum(b) ||
      String(a.created_at || '').localeCompare(String(b.created_at || '')) ||
      String(a.id || '').localeCompare(String(b.id || '')),
  );
}

export function nextModuleRowSortOrder(rows: Array<{ module_id?: string; sort_order?: string | number }>, moduleId: string) {
  const moduleRows = rows.filter((r) => r.module_id === moduleId);
  const max = moduleRows.reduce((m, r) => Math.max(m, Number(r.sort_order) || 0), -1);
  return max + 1;
}
