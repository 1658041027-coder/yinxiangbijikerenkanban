/** 记录是否已完成（任务 / 待办等） */
export function isRecordCompleted(status?: string | null) {
  const value = (status ?? '').trim().toLowerCase();
  return value === 'done' || value === 'completed' || value === '完成' || value === '已完成';
}

/** 是否应在看板「未完成」类板块中展示 */
export function isRecordPending(status?: string | null) {
  return !isRecordCompleted(status);
}

/** 已完成记录排到列表末尾，组内保持原有顺序 */
export function moveCompletedRecordsLast<T extends { status?: string | null }>(rows: T[]): T[] {
  const pending: T[] = [];
  const completed: T[] = [];
  for (const row of rows) {
    (isRecordCompleted(row.status) ? completed : pending).push(row);
  }
  return [...pending, ...completed];
}
