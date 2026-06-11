/** 台账行排序：优先 sort_order，兼容旧版同时间戳批次导入 */
export function sortModuleRows<T extends { id?: string; sort_order?: string | number; created_at?: string }>(
  rows: T[],
): T[] {
  const list = [...rows];
  if (list.length <= 1) return list;

  const sortNum = (r: T) => {
    const n = Number(r.sort_order);
    return Number.isFinite(n) ? n : 0;
  };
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

export function nextModuleRowSortOrder(db: { prepare: (sql: string) => { get: (...args: unknown[]) => unknown } }, moduleId: string) {
  const row = db.prepare('SELECT MAX(sort_order) as m FROM module_rows WHERE module_id = ?').get(moduleId) as { m: number | null };
  return (row?.m ?? -1) + 1;
}
