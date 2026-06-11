import { useEffect, useState } from 'react';
import { ImportantNotesPanel } from '@/components/ImportantNotesPanel';
import { MeetingRecordsPanel } from '@/components/MeetingRecordsPanel';
import { TaskRecordsPanel } from '@/components/TaskRecordsPanel';
import { TodoRecordsPanel } from '@/components/TodoRecordsPanel';
import type { RecordsFocus, RecordsTab } from '@/lib/recordsNav';

type Tab = RecordsTab;

export function RecordsPage({
  focus,
  onFocusHandled,
}: {
  focus: RecordsFocus | null;
  onFocusHandled: () => void;
}) {
  const [tab, setTab] = useState<Tab>('important');

  useEffect(() => {
    if (focus) setTab(focus.tab);
  }, [focus?.tab, focus?.id]);

  const focusId = focus?.id;
  const focusProps = { focusId, onFocusHandled };

  return (
    <div>
      <div className="tabs">
        {[
          ['important', '重要记事'],
          ['tasks', '任务记录'],
          ['todos', '待办事项'],
          ['meetings', '会议记录'],
        ].map(([k, label]) => (
          <button key={k} type="button" className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k as Tab)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'important' && <ImportantNotesPanel {...(tab === focus?.tab ? focusProps : {})} />}
      {tab === 'tasks' && <TaskRecordsPanel {...(tab === focus?.tab ? focusProps : {})} />}
      {tab === 'todos' && <TodoRecordsPanel {...(tab === focus?.tab ? focusProps : {})} />}
      {tab === 'meetings' && <MeetingRecordsPanel {...(tab === focus?.tab ? focusProps : {})} />}
    </div>
  );
}
