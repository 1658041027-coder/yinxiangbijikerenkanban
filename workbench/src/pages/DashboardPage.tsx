import { useEffect, useMemo, useState, ReactNode } from 'react';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, isOnCalendarDay } from '@/lib/date';
import { AutoScrollList } from '@/components/AutoScrollList';
import { MiniCalendar } from '@/components/MiniCalendar';
import { DashboardHeader } from '@/components/DashboardHeader';
import { useDataRevision } from '@/lib/dataRefresh';
import { isRecordCompleted, isRecordPending } from '@/lib/recordStatus';
import { usePageVisible } from '@/contexts/PageVisibilityContext';
import dayjs from 'dayjs';
import type { ExperimentLedgerPendingItem } from '@/lib/experimentLedger';
import type { RecordsFocus } from '@/lib/recordsNav';
import { RECORD_KIND_TO_TAB } from '@/lib/recordsNav';
import type { ProjectLedgerFocus } from '@/lib/projectsNav';

type DayRecordItem = {
  id: string;
  kind: string;
  tab: RecordsFocus['tab'];
  title: string;
  meta: string;
  sortAt: string;
};

type DashboardRecordsData = {
  allTasks: Array<Record<string, string>>;
  allTodos: Array<Record<string, string>>;
  allNotes: Array<Record<string, string>>;
  allMeetings: Array<Record<string, string>>;
};

function markCalendarDate(dates: Set<string>, value?: string) {
  if (!value?.trim()) return;
  const d = dayjs(value);
  if (!d.isValid()) return;
  dates.add(d.format('YYYY-MM-DD'));
}

/** 有记录（与右侧「某日记录」一致）的日期集合，用于日历小点 */
function collectMarkedCalendarDates(data: DashboardRecordsData): Set<string> {
  const dates = new Set<string>();

  for (const note of data.allNotes) {
    markCalendarDate(dates, note.occurred_at);
  }

  for (const task of data.allTasks) {
    if (isRecordCompleted(task.status)) continue;
    markCalendarDate(dates, task.occurred_at);
    markCalendarDate(dates, task.due_date);
  }

  for (const todo of data.allTodos) {
    if (isRecordCompleted(todo.status)) continue;
    markCalendarDate(dates, todo.occurred_at || todo.created_at);
    markCalendarDate(dates, todo.due_date);
  }

  for (const meeting of data.allMeetings) {
    markCalendarDate(dates, meeting.occurred_at);
  }

  return dates;
}

export function DashboardPage({
  onOpenRecord,
  onOpenProjectLedger,
}: {
  onOpenRecord: (focus: RecordsFocus) => void;
  onOpenProjectLedger: (focus: ProjectLedgerFocus) => void;
}) {
  const [selectedDate, setSelectedDate] = useState(dayjs().format('YYYY-MM-DD'));
  const dataRevision = useDataRevision();
  const pageVisible = usePageVisible();
  const [data, setData] = useState<{
    pendingTasks: Array<Record<string, string>>;
    pendingTodos: Array<Record<string, string>>;
    recentNotes: Array<Record<string, string>>;
    todayTodos: Array<Record<string, string>>;
    allTasks: Array<Record<string, string>>;
    allTodos: Array<Record<string, string>>;
    allNotes: Array<Record<string, string>>;
    allMeetings: Array<Record<string, string>>;
    pendingEntrust: ExperimentLedgerPendingItem[];
    pendingExperiment: ExperimentLedgerPendingItem[];
    pendingApproval: ExperimentLedgerPendingItem[];
  } | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      const [dashboard, tasks, todos, notes, meetings] = await Promise.all([
        api().dashboard.get(),
        api().tasks.list(),
        api().todos.list(),
        api().importantNotes.list(),
        api().meetings.list(),
      ]);
      if (!alive) return;
      const dash = dashboard as Record<string, unknown>;
      setData({
        ...(dashboard as Omit<
          NonNullable<typeof data>,
          'allTasks' | 'allTodos' | 'allNotes' | 'allMeetings' | 'pendingEntrust' | 'pendingExperiment' | 'pendingApproval'
        >),
        allTasks: tasks as Array<Record<string, string>>,
        allTodos: todos as Array<Record<string, string>>,
        allNotes: notes as Array<Record<string, string>>,
        allMeetings: meetings as Array<Record<string, string>>,
        pendingEntrust: (dash.pendingEntrust as ExperimentLedgerPendingItem[]) || [],
        pendingExperiment: (dash.pendingExperiment as ExperimentLedgerPendingItem[]) || [],
        pendingApproval: (dash.pendingApproval as ExperimentLedgerPendingItem[]) || [],
      });
    };
    void load();
    return () => {
      alive = false;
    };
  }, [dataRevision, pageVisible]);

  const pendingTasks = useMemo(() => {
    if (!data) return [];
    return data.allTasks.filter((t) => isRecordPending(t.status));
  }, [data]);

  const pendingTodos = useMemo(() => {
    if (!data) return [];
    return data.allTodos.filter((t) => isRecordPending(t.status));
  }, [data]);

  const selectedItems = useMemo(() => {
    if (!data) return [] as DayRecordItem[];
    const items: DayRecordItem[] = [];
    const day = selectedDate;

    for (const note of data.allNotes) {
      if (!isOnCalendarDay(note.occurred_at, day)) continue;
      items.push({
        id: note.id,
        kind: '记事',
        tab: RECORD_KIND_TO_TAB['记事'],
        title: note.event || '（无事件）',
        meta: [formatDateTime(note.occurred_at), note.location].filter(Boolean).join(' · '),
        sortAt: note.occurred_at,
      });
    }

    for (const task of data.allTasks) {
      if (isRecordCompleted(task.status)) continue;
      const onOccurred = isOnCalendarDay(task.occurred_at, day);
      const onDue = isOnCalendarDay(task.due_date, day);
      if (!onOccurred && !onDue) continue;
      const dateHint = onOccurred && onDue
        ? `记录 ${formatDate(task.occurred_at)} · 截止 ${formatDate(task.due_date)}`
        : onDue
          ? `截止 ${formatDate(task.due_date)}`
          : formatDate(task.occurred_at);
      items.push({
        id: task.id,
        kind: '任务',
        tab: RECORD_KIND_TO_TAB['任务'],
        title: task.description || '（无描述）',
        meta: `${dateHint} · ${task.level_name || '未分级'}`,
        sortAt: onOccurred ? task.occurred_at : task.due_date,
      });
    }

    for (const todo of data.allTodos) {
      if (isRecordCompleted(todo.status)) continue;
      const recordAt = todo.occurred_at || todo.created_at;
      const onRecord = isOnCalendarDay(recordAt, day);
      const onDue = isOnCalendarDay(todo.due_date, day);
      if (!onRecord && !onDue) continue;
      const dateHint = onRecord && onDue
        ? `记录 ${formatDate(recordAt)} · 截止 ${formatDate(todo.due_date)}`
        : onDue
          ? `截止 ${formatDate(todo.due_date)}`
          : formatDate(recordAt);
      items.push({
        id: todo.id,
        kind: '待办',
        tab: RECORD_KIND_TO_TAB['待办'],
        title: todo.title || '（无标题）',
        meta: dateHint,
        sortAt: onRecord ? recordAt : todo.due_date,
      });
    }

    for (const meeting of data.allMeetings) {
      if (!isOnCalendarDay(meeting.occurred_at, day)) continue;
      const participants = meeting.participants?.trim();
      items.push({
        id: meeting.id,
        kind: '会议',
        tab: RECORD_KIND_TO_TAB['会议'],
        title: meeting.title || '（无标题）',
        meta: [formatDateTime(meeting.occurred_at), participants].filter(Boolean).join(' · '),
        sortAt: meeting.occurred_at,
      });
    }

    return items.sort((a, b) => dayjs(b.sortAt).valueOf() - dayjs(a.sortAt).valueOf());
  }, [data, selectedDate]);

  const markedDates = useMemo(() => {
    if (!data) return new Set<string>();
    return collectMarkedCalendarDates(data);
  }, [data]);

  return (
    <div className="dashboard-compact">
      <DashboardHeader date={selectedDate} />

      <div className="dashboard-top-row">
        <section className="card dashboard-card-calendar">
          <div className="card-header card-header-compact">日历</div>
          <div className="card-body card-body-compact">
            <MiniCalendar
              selectedDate={selectedDate}
              onSelectDate={setSelectedDate}
              markedDates={markedDates}
            />
          </div>
        </section>

        <section className="card dashboard-card-day">
          <div className="card-header card-header-compact">
            {dayjs(selectedDate).format('M月D日')} 记录
            <span className="badge-count">{selectedItems.length}</span>
          </div>
          <div className="card-body card-body-compact dashboard-day-records-body">
            {selectedItems.length === 0 ? (
              <div className="empty empty-compact">该日暂无记录</div>
            ) : (
              <AutoScrollList>
                {selectedItems.map((item) => (
                  <button
                    key={`${item.kind}-${item.id}`}
                    type="button"
                    className="list-item list-item-compact list-item-clickable"
                    onClick={() => onOpenRecord({ tab: item.tab, id: item.id })}
                    title="查看记录详情"
                  >
                    <span className="item-kind-tag">{item.kind}</span>
                    <div className="list-item-body">
                      <div className="list-item-title">{item.title}</div>
                      <div className="list-item-meta">{item.meta}</div>
                    </div>
                  </button>
                ))}
              </AutoScrollList>
            )}
          </div>
        </section>
      </div>

      <div className="dashboard-boards-row dashboard-boards-row--auto">
        {data && pendingTasks.length > 0 ? (
          <CompactBoard title="未完成任务" count={pendingTasks.length}>
            {pendingTasks.map((t) => (
              <CompactItem
                key={t.id}
                title={t.description}
                meta={`${formatDate(t.occurred_at)} · ${t.level_name || '未分级'}`}
                onClick={() => onOpenRecord({ tab: 'tasks', id: t.id })}
              />
            ))}
          </CompactBoard>
        ) : null}
        {data && pendingTodos.length > 0 ? (
          <CompactBoard title="未完成待办" count={pendingTodos.length}>
            {pendingTodos.map((t) => (
              <CompactItem
                key={t.id}
                title={t.title}
                meta={`截止 ${formatDate(t.due_date)}`}
                onClick={() => onOpenRecord({ tab: 'todos', id: t.id })}
              />
            ))}
          </CompactBoard>
        ) : null}
        <CompactBoard title="最近重要记事" count={data?.recentNotes.length} empty="暂无">
          {data?.recentNotes.map((n) => (
            <CompactItem
              key={n.id}
              title={n.event}
              meta={`${formatDateTime(n.occurred_at)}${n.location ? ` · ${n.location}` : ''}`}
              onClick={() => onOpenRecord({ tab: 'important', id: n.id })}
            />
          ))}
        </CompactBoard>
      </div>

      <div className="dashboard-boards-row">
        <LedgerBoard
          title="未委托"
          items={data?.pendingEntrust}
          empty="暂无"
          onOpen={(item) => onOpenProjectLedger({ projectId: item.projectId, moduleId: item.moduleId, rowId: item.id })}
        />
        <LedgerBoard
          title="未试验"
          items={data?.pendingExperiment}
          empty="暂无"
          onOpen={(item) => onOpenProjectLedger({ projectId: item.projectId, moduleId: item.moduleId, rowId: item.id })}
        />
        <LedgerBoard
          title="未报审"
          items={data?.pendingApproval}
          empty="暂无"
          onOpen={(item) => onOpenProjectLedger({ projectId: item.projectId, moduleId: item.moduleId, rowId: item.id })}
        />
      </div>
    </div>
  );
}

function LedgerBoard({
  title,
  items,
  empty,
  onOpen,
}: {
  title: string;
  items?: ExperimentLedgerPendingItem[];
  empty: string;
  onOpen: (item: ExperimentLedgerPendingItem) => void;
}) {
  const list = items || [];
  return (
    <CompactBoard title={title} count={list.length} empty={empty}>
      {list.map((item) => (
        <CompactItem
          key={item.id}
          title={item.title}
          meta={item.meta}
          onClick={() => onOpen(item)}
        />
      ))}
    </CompactBoard>
  );
}

function CompactBoard({
  title,
  count,
  empty,
  children,
}: {
  title: string;
  count?: number;
  empty: string;
  children?: ReactNode;
}) {
  const has = (count ?? 0) > 0;
  return (
    <section className="card dashboard-card-board">
      <div className="card-header card-header-compact">
        {title}
        <span className="badge-count">{count ?? 0}</span>
      </div>
      <div className="card-body card-body-compact list-scroll-board">
        {has ? <AutoScrollList>{children}</AutoScrollList> : <div className="empty empty-compact">{empty}</div>}
      </div>
    </section>
  );
}

function CompactItem({ title, meta, onClick }: { title: string; meta: string; onClick: () => void }) {
  return (
    <button
      type="button"
      className="list-item list-item-compact list-item-clickable"
      onClick={onClick}
      title="查看记录详情"
    >
      <div className="list-item-body">
        <div className="list-item-title">{title}</div>
        <div className="list-item-meta">{meta}</div>
      </div>
    </button>
  );
}
