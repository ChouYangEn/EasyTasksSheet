import { useId, useMemo, useState, type MouseEvent } from 'react';
import type { Status } from '../../../shared/projects.ts';
import type { Task } from '../../../shared/tasks.ts';
import { todayString } from '../../lib/format.ts';
import { useProjectsById, useStatuses, useStatusesById, useUsersById } from '../../lib/hooks.ts';
import { openTask } from '../../lib/openTask.ts';
import { readStorage, writeStorage } from '../../lib/storage.ts';
import { Avatar, Badge, ColorDot, DueDate, Icon, Spinner, StatusBadge } from '../../ui/index.ts';
import { HourglassIcon } from '../delay-link/DependencyBadge.tsx';
import { depFields } from '../delay-link/depFields.ts';
import { toggleDoneStatus, type GroupMode, type TaskGroup } from './model.ts';
import { useStatusChange } from './useStatusChange.ts';
import './mobile.css';

/** 與桌面版表格共用同一份「收合的群組」（ListTable.tsx） */
const COLLAPSED_KEY = 'tasks.list.collapsed';
/** 每組一次最多畫幾張卡片（手機上幾百張卡片捲起來很吃力） */
export const CARD_PAGE = 30;

function readCollapsed(): string[] {
  try {
    const v = JSON.parse(readStorage(COLLAPSED_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function GroupTitle({ group }: { group: TaskGroup }) {
  const users = useUsersById();
  const projects = useProjectsById();
  if (group.mode === 'status') return <StatusBadge statusId={group.id} />;
  if (group.mode === 'assignee')
    return (
      <span className="tl-person">
        <Avatar userId={group.id} size="xs" tooltip={false} />
        <span>{group.id == null ? '未指派' : (users.get(group.id)?.displayName ?? '—')}</span>
      </span>
    );
  const p = group.id != null ? projects.get(group.id) : undefined;
  return (
    <span className="tl-person">
      <ColorDot color={p?.color} size="md" />
      <span>{p?.name ?? '—'}</span>
    </span>
  );
}

/** 點卡片上的空白處也開啟詳情（完成圈、標題由它們自己處理） */
function onCardClick(e: MouseEvent<HTMLElement>, open: () => void) {
  if ((e.target as HTMLElement).closest('button, a, input, label')) return;
  open();
}

function Card({
  task,
  statuses,
  today,
  onToggleDone,
}: {
  task: Task;
  statuses: Status[];
  today: string;
  onToggleDone: (task: Task) => void;
}) {
  const statusesById = useStatusesById();
  const users = useUsersById();
  const projects = useProjectsById();
  const done = statusesById.get(task.statusId)?.category === 'done';
  const temp = task.id < 0;
  const project = projects.get(task.projectId);
  const assignee = task.assigneeId != null ? users.get(task.assigneeId) : undefined;
  const waiting = !done && depFields(task).isBlocked;
  const canToggle = !temp && toggleDoneStatus(statuses, task.statusId) != null;
  const open = () => {
    if (!temp) openTask(task.id);
  };
  return (
    <li
      className="lc-card"
      data-task-id={task.id}
      data-done={done || undefined}
      data-temp={temp || undefined}
      onClick={(e) => onCardClick(e, open)}
    >
      {temp ? (
        <span className="lc-check" aria-hidden="true">
          <Spinner size={16} />
        </span>
      ) : (
        <button
          type="button"
          className="lc-check"
          data-checked={done || undefined}
          aria-pressed={done}
          aria-label={`${done ? '標為未完成' : '完成任務'}：${task.title}`}
          disabled={!canToggle}
          onClick={() => onToggleDone(task)}
        >
          <span className="lc-check-ring">
            <Icon name="check" size={14} strokeWidth={2} />
          </span>
        </button>
      )}
      <div className="lc-main">
        <button type="button" className="lc-title" aria-label={`開啟任務：${task.title}`} onClick={open}>
          <span className="lc-title-text">{task.title}</span>
        </button>
        <div className="lc-meta">
          <StatusBadge statusId={task.statusId} className="lc-status" />
          {waiting && (
            <span className="dep-badge dep-badge--waiting" data-testid="lc-waiting">
              <HourglassIcon size={12} />
              等待中
            </span>
          )}
          {task.dueDate && (
            <span className="lc-due">
              <Icon name="calendar" size={12} />
              <DueDate date={task.dueDate} done={done} today={today} />
            </span>
          )}
          <span className="lc-assignee">
            <Avatar user={assignee ?? null} size="xs" tooltip={false} />
            <span className="lc-ellipsis">{assignee?.displayName ?? '未指派'}</span>
          </span>
          <span className="lc-project">
            <ColorDot color={project?.color} />
            <span className="lc-ellipsis">{project?.name ?? '—'}</span>
          </span>
        </div>
      </div>
    </li>
  );
}

function Group({
  group,
  mode,
  collapsed,
  onToggle,
  statuses,
  today,
  onToggleDone,
}: {
  group: TaskGroup;
  mode: GroupMode;
  collapsed: boolean;
  onToggle: () => void;
  statuses: Status[];
  today: string;
  onToggleDone: (task: Task) => void;
}) {
  const [limit, setLimit] = useState(CARD_PAGE);
  const headId = useId();
  const listId = useId();
  const shown = group.tasks.slice(0, limit);
  const rest = group.tasks.length - shown.length;
  return (
    <section
      className="lc-group"
      data-group={group.key}
      aria-labelledby={mode === 'none' ? undefined : headId}
    >
      {mode !== 'none' && (
        <h3 className="lc-group-head" id={headId}>
          <button
            type="button"
            className="lc-group-toggle"
            aria-expanded={!collapsed}
            aria-controls={collapsed ? undefined : listId}
            onClick={onToggle}
          >
            <Icon name={collapsed ? 'chevronRight' : 'chevronDown'} />
            <GroupTitle group={group} />
            <Badge count>{group.tasks.length}</Badge>
          </button>
        </h3>
      )}
      {!collapsed && (
        <>
          <ul className="lc-list" id={listId}>
            {shown.map((t) => (
              <Card key={t.id} task={t} statuses={statuses} today={today} onToggleDone={onToggleDone} />
            ))}
          </ul>
          {rest > 0 && (
            <button type="button" className="lc-more" onClick={() => setLimit((n) => n + CARD_PAGE)}>
              再顯示 {Math.min(CARD_PAGE, rest)} 件（還有 {rest} 件）
            </button>
          )}
        </>
      )}
    </section>
  );
}

/**
 * 手機（< 768px）的任務清單：卡片列（docs/design/ui-b-p4.md §5）。桌面版的表格在手機上標題只剩幾個字，
 * 所以改成每件任務一張卡：完成圈、標題、狀態、到期日、負責人、專案。
 * - 點卡片開詳情；點完成圈直接完成（狀態改成第一個完成類狀態），跳出「已完成『…』· 復原」。
 *   已完成的再點一次改回第一個待辦類狀態（規則同桌面版清單的完成鈕）。
 * - 分組、排序、篩選沿用清單頁的設定（網址參數）；收合的群組與桌面版共用同一份紀錄。
 *   沒有任務的群組不顯示（桌面版顯示空群組是為了放插入列，手機沒有插入列）。
 * - 欄位編輯、拖曳排序、插入列不在卡片上：改內容進詳情，新增用底部的「＋」。
 */
export function ListCards({ groups, mode }: { groups: TaskGroup[]; mode: GroupMode }) {
  const statusList = useStatuses().data;
  const statuses = useMemo(() => statusList ?? [], [statusList]);
  const [collapsed, setCollapsed] = useState<string[]>(readCollapsed);
  const [today] = useState(() => todayString());
  const change = useStatusChange();

  const toggleGroup = (key: string) => {
    const next = collapsed.includes(key) ? collapsed.filter((k) => k !== key) : [...collapsed, key];
    setCollapsed(next);
    writeStorage(COLLAPSED_KEY, JSON.stringify(next));
  };
  const onToggleDone = (task: Task) => {
    const next = toggleDoneStatus(statuses, task.statusId);
    if (next == null) return;
    change(task, next, statuses.find((s) => s.id === next)?.category === 'done');
  };

  return (
    <div className="lc-root" data-testid="list-cards">
      {groups
        .filter((g) => g.tasks.length > 0)
        .map((g) => (
          <Group
            key={g.key}
            group={g}
            mode={mode}
            collapsed={mode !== 'none' && collapsed.includes(g.key)}
            onToggle={() => toggleGroup(g.key)}
            statuses={statuses}
            today={today}
            onToggleDone={onToggleDone}
          />
        ))}
    </div>
  );
}
