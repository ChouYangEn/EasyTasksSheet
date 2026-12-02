import { useId, useMemo, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { PersonalItem, PersonalStatus } from '../../../shared/personal.ts';
import type { Status } from '../../../shared/projects.ts';
import type { Task } from '../../../shared/tasks.ts';
import { useCurrentUser } from '../../lib/auth.ts';
import { useProjectsById, useStatuses, useStatusesById } from '../../lib/hooks.ts';
import { openTask } from '../../lib/openTask.ts';
import { GLOBAL_QUICKADD_ATTR } from '../../lib/shortcuts.ts';
import { quote } from '../../lib/taskUndoModel.ts';
import type { UndoHandleRef } from '../../lib/taskUndo.ts';
import { toast } from '../../lib/toast.ts';
import { performUndoEntry } from '../../lib/undo.ts';
import {
  Badge,
  Button,
  Checkbox,
  ColorDot,
  DueDate,
  EmptyState,
  ErrorState,
  Icon,
  Menu,
  StatusBadge,
  Tooltip,
} from '../../ui/index.ts';
import { HourglassIcon } from '../delay-link/DependencyBadge.tsx';
import { depFields } from '../delay-link/depFields.ts';
import { blockedTooltip } from '../delay-link/depText.ts';
import { useOptimisticUpdate } from '../tasks/data.ts';
import { useUpdateTodo, type Agenda } from './api.ts';
import {
  agendaDateText,
  BUCKET_LIMIT,
  completionStatus,
  isWaitingTask,
  reopenStatus,
  visibleEntries,
  type AgendaDate,
  type AgendaEntry,
} from './model.ts';
import { PinButton } from './PinButton.tsx';
import { SkeletonRows } from './TaskSections.tsx';
import { StatusChip } from './TodoStatus.tsx';
import { useOpenTodo } from './todoNav.ts';

/** 完成後的提示停留時間（帶「復原」鈕） */
const DONE_TOAST_MS = 6000;
/** 「已完成」那一組預設顯示的筆數 */
const DONE_LIMIT = 5;

/* ── 列 ─────────────────────── */

/** ↑ ↓ 在清單的列之間移動（focus 在標題上時） */
function moveRowFocus(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
  const current = (e.target as HTMLElement).closest<HTMLElement>('.mw-title');
  if (!current) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLElement>('.mw-title')];
  const next = all[all.indexOf(current) + (e.key === 'ArrowDown' ? 1 : -1)];
  e.preventDefault();
  next?.focus();
}

/** 點列上的空白處也開啟（按鈕、選單由它們自己處理） */
function onRowClick(e: MouseEvent<HTMLElement>, open: () => void) {
  if ((e.target as HTMLElement).closest('button, a, input, label, [role="menu"]')) return;
  open();
}

/** 列因為完成而離開清單前，先把 focus 交給下一列（沒有就上一列），鍵盤使用者可以連續處理 */
function focusNeighborRow(from: HTMLElement) {
  const row = from.closest<HTMLElement>('.mw-row');
  const next = row?.nextElementSibling ?? row?.previousElementSibling;
  const target = next?.querySelector<HTMLElement>('.mw-check, .mw-title');
  if (target) requestAnimationFrame(() => target.isConnected && target.focus());
}

function CheckCircle({
  checked,
  label,
  onClick,
}: {
  checked: boolean;
  label: string;
  onClick: (() => void) | null;
}) {
  // 唯讀（檢視其他成員）：不顯示完成圈，避免看起來可以點
  if (!onClick) return null;
  return (
    <button
      type="button"
      className="mw-check"
      data-checked={checked || undefined}
      aria-label={label}
      title={label}
      onClick={(e) => {
        focusNeighborRow(e.currentTarget);
        onClick();
      }}
    >
      <span className="mw-check-ring">
        <Icon name="check" size={12} />
      </span>
    </button>
  );
}

/**
 * 日期欄：到期日用共用的 DueDate（逾期 / 今天到期上色）；
 * 只有開始日（startDate）時寫「已開始」或「週五開始」，不上色（沒有期限，不算逾期）。
 */
function RowDate({
  when,
  startDate,
  done,
  today,
}: {
  when: AgendaDate | null;
  startDate?: string | null;
  done: boolean;
  today: string;
}) {
  if (!when) return <span className="mw-date mw-date--none" aria-hidden="true" />;
  if (when.kind === 'start') {
    const start = startDate ?? when.date;
    return (
      <span className="mw-date mw-date--start">
        {start < today ? '已開始' : `${agendaDateText(start, today)}開始`}
      </span>
    );
  }
  return (
    <DueDate
      date={when.date}
      done={done}
      today={today}
      text={agendaDateText(when.date, today)}
      className="mw-date"
    />
  );
}

type TaskActions = {
  /** null = 唯讀（檢視其他成員） */
  onToggleDone: ((task: Task, done: boolean) => void) | null;
  onStatus: ((task: Task, statusId: number) => void) | null;
  statuses: Status[];
};

function TaskRow({
  task,
  when,
  done,
  today,
  actions,
}: {
  task: Task;
  when: AgendaDate | null;
  done: boolean;
  today: string;
  actions: TaskActions;
}) {
  const projects = useProjectsById();
  const project = projects.get(task.projectId);
  const statusName = actions.statuses.find((s) => s.id === task.statusId)?.name ?? '—';
  const waiting = !done && isWaitingTask(task);
  const { onToggleDone, onStatus } = actions;

  return (
    <li
      className={`mw-row${done ? ' is-done' : ''}`}
      data-task-id={task.id}
      data-readonly={onToggleDone ? undefined : true}
      onClick={(e) => onRowClick(e, () => openTask(task.id))}
    >
      <CheckCircle
        checked={done}
        label={`${done ? '標為未完成' : '完成任務'}：${task.title}`}
        onClick={onToggleDone ? () => onToggleDone(task, !done) : null}
      />
      <button
        type="button"
        className="mw-title"
        aria-label={`開啟任務：${task.title}`}
        onClick={() => openTask(task.id)}
      >
        {task.title}
      </button>
      <span className="mw-meta">
        {waiting && (
          <Tooltip content={blockedTooltip({ ...depFields(task), dueDate: task.dueDate }, today)}>
            <span className="dep-badge dep-badge--waiting mw-waiting" data-testid="mw-waiting">
              <HourglassIcon size={12} />
              等待中
            </span>
          </Tooltip>
        )}
        {onStatus ? (
          <Menu
            align="end"
            width={160}
            label="變更狀態"
            trigger={(p) => (
              <StatusBadge
                {...p}
                statusId={task.statusId}
                interactive
                className="mw-status"
                aria-label={`狀態：${statusName}，點擊變更：${task.title}`}
              />
            )}
            items={actions.statuses.map((s) => ({
              key: String(s.id),
              label: s.name,
              icon: s.id === task.statusId ? <Icon name="check" /> : <span className="mw-menu-gap" />,
              onSelect: () => {
                if (s.id !== task.statusId) onStatus(task, s.id);
              },
            }))}
          />
        ) : (
          <StatusBadge statusId={task.statusId} className="mw-status" />
        )}
        <span className="mw-project">
          <Tooltip content={project?.name}>
            <ColorDot color={project?.color} />
          </Tooltip>
          <span className="mw-project-name">{project?.name ?? '—'}</span>
        </span>
        <RowDate when={when} startDate={task.startDate} done={done} today={today} />
      </span>
      <span className="mw-pin">
        <PinButton taskId={task.id} size="sm" />
      </span>
    </li>
  );
}

type TodoActions = {
  /** null = 唯讀 */
  onSave: ((id: number, patch: { isDone?: boolean; status?: PersonalStatus }) => void) | null;
  onOpen: (id: number) => void;
};

function TodoRow({
  todo,
  when,
  today,
  actions,
}: {
  todo: PersonalItem;
  when: AgendaDate | null;
  today: string;
  actions: TodoActions;
}) {
  const { onSave, onOpen } = actions;
  return (
    <li
      className="mw-row mw-row--todo"
      data-agenda-todo={todo.id}
      data-readonly={onSave ? undefined : true}
      onClick={(e) => onRowClick(e, () => onOpen(todo.id))}
    >
      <CheckCircle
        checked={false}
        label={`完成待辦：${todo.title}`}
        onClick={onSave ? () => onSave(todo.id, { isDone: true }) : null}
      />
      <button
        type="button"
        className="mw-title"
        aria-label={`開啟個人待辦：${todo.title}`}
        onClick={() => onOpen(todo.id)}
      >
        {todo.title}
      </button>
      <span className="mw-meta">
        <StatusChip
          status={todo.status}
          title={todo.title}
          readOnly={!onSave}
          onChange={(status) => onSave?.(todo.id, { status })}
        />
        <span className="mw-kind-slot">
          <Badge className="mw-kind">個人待辦</Badge>
        </span>
        <RowDate when={when} done={false} today={today} />
      </span>
      <span className="mw-pin" aria-hidden="true" />
    </li>
  );
}

/* ── 分組 ─────────────────────── */

function Group({
  bucket,
  label,
  count,
  hidden,
  expanded,
  onToggle,
  children,
}: {
  bucket: string;
  label: string;
  count: number;
  hidden: number;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="mw-group" data-bucket={bucket} data-count={count} aria-labelledby={id}>
      <h3 id={id} className="mw-group-head">
        <span className="mw-group-label">{label}</span>
        <span className="mw-group-sep" aria-hidden="true">
          ·
        </span>
        <span className="mw-group-count">
          {count}
          <span className="sr-only"> 件</span>
        </span>
      </h3>
      <ul className="mw-list" aria-labelledby={id} onKeyDown={moveRowFocus}>
        {children}
      </ul>
      {(hidden > 0 || expanded) && (
        <button type="button" className="mw-more" aria-expanded={expanded} onClick={onToggle}>
          {expanded ? '收合' : `另外 ${hidden} 件…`}
        </button>
      )}
    </section>
  );
}

/** 把頂欄的快速新增叫出來（與快捷鍵 N 相同；QuickAdd 本身由 P1 負責） */
function focusQuickAdd() {
  const el = document.querySelector<HTMLElement>(`[${GLOBAL_QUICKADD_ATTR}]`);
  el?.scrollIntoView({ block: 'nearest' });
  el?.focus();
}

/**
 * 「我的工作」主清單：任務與個人待辦依時間分組（逾期 / 今天 / 本週 / 之後 / 沒有日期）。
 * 每列左邊的圓圈一點就完成（可用 Ctrl+Z 或提示上的「復原」取消）；狀態徽章點開可以直接改。
 * readOnly（檢視其他成員）時只顯示、不能操作。
 */
export function AgendaSection({
  agenda,
  readOnly,
  text,
}: {
  agenda: Agenda;
  readOnly: boolean;
  text: { title: string; empty: string };
}) {
  const me = useCurrentUser();
  const statusList = useStatuses().data;
  const statusesById = useStatusesById();
  const update = useOptimisticUpdate();
  const updateTodo = useUpdateTodo();
  const openTodo = useOpenTodo();
  const [showDone, setShowDone] = useState(false);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [todoError, setTodoError] = useState(false);

  const statuses = useMemo(() => statusList ?? [], [statusList]);
  const doneStatus = useMemo(() => completionStatus(statuses), [statuses]);
  const openStatus = useMemo(() => reopenStatus(statuses), [statuses]);

  const toggle = (bucket: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(bucket)) next.delete(bucket);
      else next.add(bucket);
      return next;
    });

  const patchStatus = (task: Task, statusId: number, done: boolean) => {
    const handle: UndoHandleRef = { id: null };
    const name = quote(task.title);
    update
      .mutateAsync({
        id: task.id,
        patch: { statusId },
        userId: me?.id,
        undo: done ? { label: `完成任務${name}`, handle } : { handle },
      })
      .then(
        () => {
          if (!done) return;
          toast({
            tone: 'success',
            title: `已完成${name}`,
            action: { label: '復原', onClick: () => void performUndoEntry(handle.id) },
            duration: DONE_TOAST_MS,
          });
        },
        // 失敗：樂觀更新已回復，錯誤由全域 toast 顯示
        () => undefined,
      );
  };

  const taskActions: TaskActions = {
    statuses,
    onToggleDone:
      readOnly || !doneStatus || !openStatus
        ? null
        : (task, done) => patchStatus(task, done ? doneStatus.id : openStatus.id, done),
    onStatus: readOnly
      ? null
      : (task, statusId) => patchStatus(task, statusId, statusesById.get(statusId)?.category === 'done'),
  };

  const todoActions: TodoActions = {
    onOpen: openTodo,
    onSave: readOnly
      ? null
      : (id, patch) => {
          setTodoError(false);
          updateTodo.mutateAsync({ id, ...patch }).catch(() => setTodoError(true));
        },
  };

  const renderEntry = (e: AgendaEntry) =>
    e.kind === 'task' ? (
      <TaskRow
        key={e.key}
        task={e.task}
        when={e.when}
        done={false}
        today={agenda.today}
        actions={taskActions}
      />
    ) : (
      <TodoRow key={e.key} todo={e.todo} when={e.when} today={agenda.today} actions={todoActions} />
    );

  let body: ReactNode;
  if (!agenda.ready && agenda.error) body = <ErrorState error={agenda.error} onRetry={agenda.retry} />;
  else if (!agenda.ready) body = <SkeletonRows n={5} />;
  else {
    const groups = agenda.groups.filter((g) => g.entries.length > 0);
    const done = visibleEntries(agenda.done, DONE_LIMIT, expanded.has('done'));
    body = (
      <>
        {groups.length === 0 && (
          <EmptyState
            icon="listCheck"
            title={text.empty}
            description={
              readOnly ? undefined : '指派給你的任務和你的個人待辦會依到期日排在這裡。先記下一件要做的事吧。'
            }
            action={
              readOnly ? undefined : (
                <Button variant="primary" icon="plus" onClick={focusQuickAdd}>
                  新增任務
                </Button>
              )
            }
          />
        )}
        {groups.map((g) => {
          const isOpen = expanded.has(g.bucket);
          const { shown, hidden } = visibleEntries(g.entries, BUCKET_LIMIT[g.bucket], isOpen);
          return (
            <Group
              key={g.bucket}
              bucket={g.bucket}
              label={g.label}
              count={g.entries.length}
              hidden={hidden}
              expanded={isOpen && g.entries.length > BUCKET_LIMIT[g.bucket]}
              onToggle={() => toggle(g.bucket)}
            >
              {shown.map(renderEntry)}
            </Group>
          );
        })}
        {showDone && agenda.done.length > 0 && (
          <Group
            bucket="done"
            label="已完成"
            count={agenda.done.length}
            hidden={done.hidden}
            expanded={expanded.has('done') && agenda.done.length > DONE_LIMIT}
            onToggle={() => toggle('done')}
          >
            {done.shown.map((t) => (
              <TaskRow
                key={t.id}
                task={t}
                when={t.dueDate ? { date: t.dueDate, kind: 'due' } : null}
                done
                today={agenda.today}
                actions={taskActions}
              />
            ))}
          </Group>
        )}
        {showDone && agenda.done.length === 0 && <p className="mw-note">還沒有已完成的任務</p>}
        {todoError && (
          <p className="pl-field-error pl-section-error" role="alert">
            儲存失敗，請再試一次
          </p>
        )}
        <div className="mw-foot">
          <Checkbox label="顯示已完成" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
        </div>
      </>
    );
  }

  return (
    <section className="pl-card mw-agenda" aria-label={text.title}>
      {body}
    </section>
  );
}
