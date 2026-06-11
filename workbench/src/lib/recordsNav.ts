export type RecordsTab = 'important' | 'tasks' | 'todos' | 'meetings';

export type RecordsFocus = { tab: RecordsTab; id: string };

export const RECORD_KIND_TO_TAB: Record<string, RecordsTab> = {
  记事: 'important',
  任务: 'tasks',
  待办: 'todos',
  会议: 'meetings',
};
