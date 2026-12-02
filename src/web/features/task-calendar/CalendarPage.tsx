import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useSearchParams } from 'react-router';
import type { Task } from '../../../shared/tasks.ts';
import { errorMessage } from '../../lib/api.ts';
import { statusTone, tagVars } from '../../lib/colors.ts';
import { dueState, dueStateText } from '../../lib/dates.ts';
import { hasActiveFilters } from '../../lib/filters.ts';
import { todayString } from '../../lib/format.ts';
import { useProjectsById, useStatusesById, useTasks, useUpdateTask, useUsersById } from '../../lib/hooks.ts';
import { openTask } from '../../lib/openTask.ts';
import { useCan } from '../../lib/permissions.ts';
import { isEditableTarget } from '../../lib/shortcuts.ts';
import { readStorage, useIsMobile, useMediaQuery, writeStorage } from '../../lib/storage.ts';
import type { UndoHandleRef } from '../../lib/taskUndo.ts';
import { toast, truncate } from '../../lib/toast.ts';
import { performUndoEntry } from '../../lib/undo.ts';
import { useTaskFilters } from '../../lib/useTaskFilters.ts';
import { NoFilterResults } from '../../shell/FilterBar.tsx';
import { ViewTabsActions } from '../../shell/ViewTabs.tsx';
import { Alert, Badge, Button, ErrorState, Icon, Select, Skeleton } from '../../ui/index.ts';
import { DatePopover, type DatePopoverState } from '../gantt/DatePopover.tsx';
import { dayLabel, WEEKDAY_LABELS } from '../calendar/dates.ts';
import {
  CAL_MODE_LABEL,
  CAL_MODES,
  COLOR_BY_LABEL,
  containsDay,
  dateUndoLabel,
  isUnscheduled,
  keyboardDelta,
  dragPatch,
  layoutWeeks,
  monthDay,
  parseAnchor,
  parseCalMode,
  parseColorBy,
  rangeTitle,
  shiftAnchor,
  spanText,
  taskSpan,
  tasksOnDay,
  visibleRange,
  visibleWeek,
  withPatch,
  type CalMode,
  type ColorBy,
  type DatePatch,
  type Segment,
  type WeekLayout,
} from './model.ts';
import { useCalendarDrag, type CalDrag, type DragSource } from './useCalendarDrag.ts';
import '../gantt/gantt.css';
import { NoTasksYet } from '../tasks/NoTasksYet.tsx';
import './taskCalendar.css';

const MODE_KEY = 'ts.calendar.mode';
const COLOR_KEY = 'ts.calendar.color';
const SIDE_KEY = 'ts.calendar.side';
const ERROR_HIDE_MS = 8000;
const SCHEDULED_TOAST_MS = 5000;
/** 未排程清單一次最多畫幾筆（數百件時不卡） */
const SIDE_PAGE = 100;

type SaveError = { task: Task; patch: DatePatch; message: string };

/** 任務月曆檢視（/tasks/calendar）：月 / 週、跨日色條、拖曳改日期、未排程側欄 */
export function CalendarPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const narrow = useMediaQuery('(max-width: 1023px)');
  const wide = useMediaQuery('(min-width: 1280px)');
  // 手機（< 768px）：未排程改成月曆上方的一條提醒，點開是清單（docs/design/ui-b-p4.md §7）
  const mobile = useIsMobile();
  const [remindOpen, setRemindOpen] = useState(false);
  const [today] = useState(() => todayString());

  const setParams = useCallback(
    (patch: Record<string, string | null>) =>
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v == null) next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      ),
    [setSearchParams],
  );

  // 檢視：URL > localStorage（手動切換時寫入）> 窄螢幕預設週、其餘預設月
  const [storedMode, setStoredMode] = useState(() => parseCalMode(readStorage(MODE_KEY)));
  const mode: CalMode = parseCalMode(searchParams.get('cal')) ?? storedMode ?? (narrow ? 'week' : 'month');
  const [storedColor, setStoredColor] = useState(() => parseColorBy(readStorage(COLOR_KEY)));
  const colorBy: ColorBy = parseColorBy(searchParams.get('color')) ?? storedColor ?? 'project';
  const anchor = parseAnchor(searchParams.get('date')) ?? today;
  const range = useMemo(() => visibleRange(mode, anchor), [mode, anchor]);

  const changeMode = (m: CalMode) => {
    setStoredMode(m);
    writeStorage(MODE_KEY, m);
    setParams({ cal: m });
  };
  const changeColor = (c: ColorBy) => {
    setStoredColor(c);
    writeStorage(COLOR_KEY, c);
    setParams({ color: c });
  };
  const goPeriod = (delta: number) => setParams({ date: shiftAnchor(mode, anchor, delta) });
  const goToday = () => setParams({ date: null });

  const { filters } = useTaskFilters();
  const tasksQuery = useTasks(filters);
  const update = useUpdateTask({ silentError: true });
  const canEdit = useCan('tasks.edit');
  const statusesById = useStatusesById();
  const projectsById = useProjectsById();
  const usersById = useUsersById();

  // 樂觀更新：送出期間以覆寫值顯示新日期；失敗時移除覆寫 = 回到原日期
  const [overrides, setOverrides] = useState<Map<number, DatePatch>>(() => new Map());
  const [saveError, setSaveError] = useState<SaveError | null>(null);
  const [popover, setPopover] = useState<DatePopoverState | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [sideOpen, setSideOpen] = useState(() => {
    const v = readStorage(SIDE_KEY);
    return v == null ? null : v === '1';
  });
  const sideIsOpen = !mobile && (sideOpen ?? !narrow);
  const [sideLimit, setSideLimit] = useState(SIDE_PAGE);
  const [announce, setAnnounce] = useState('');
  const pendingFocus = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const tasks = useMemo(() => {
    const list = tasksQuery.data ?? [];
    if (!overrides.size) return list;
    return list.map((t) => {
      const o = overrides.get(t.id);
      return o ? withPatch(t, o) : t;
    });
  }, [tasksQuery.data, overrides]);

  const changeDates = useCallback(
    (task: Task, patch: DatePatch, opts: { scheduled?: boolean } = {}) => {
      setSaveError(null);
      setOverrides((m) => new Map(m).set(task.id, { ...m.get(task.id), ...patch }));
      const title = truncate(task.title);
      const after = withPatch(task, patch);
      const handle: UndoHandleRef = { id: null };
      update
        .mutateAsync({ id: task.id, ...patch, undo: { label: dateUndoLabel(title, after), handle } })
        .then(
          () => {
            const span = taskSpan(after);
            setAnnounce(`已更新『${title}』：${span ? spanText(span) : '未排程'}`);
            if (!opts.scheduled) return;
            toast({
              tone: 'success',
              title: `已排入『${title}』：${span ? spanText(span) : ''}`,
              action: { label: '復原', onClick: () => void performUndoEntry(handle.id) },
              duration: SCHEDULED_TOAST_MS,
            });
          },
          (err: unknown) => setSaveError({ task, patch, message: errorMessage(err) }),
        )
        .finally(() =>
          setOverrides((m) => {
            const next = new Map(m);
            next.delete(task.id);
            return next;
          }),
        );
    },
    [update],
  );

  const onDrop = useCallback(
    (task: Task, patch: DatePatch, source: DragSource) => {
      pendingFocus.current = task.id;
      changeDates(task, patch, { scheduled: source.kind === 'schedule' });
    },
    [changeDates],
  );
  const dnd = useCalendarDrag({ enabled: canEdit, onDrop });

  useEffect(() => {
    if (!saveError) return;
    const t = window.setTimeout(() => setSaveError(null), ERROR_HIDE_MS);
    return () => window.clearTimeout(t);
  }, [saveError]);

  // 拖曳 / 鍵盤改日期後，焦點回到該任務的色條（色條可能換到別週重新掛載）
  useEffect(() => {
    const id = pendingFocus.current;
    if (id == null || dnd.drag) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-task-id="${id}"]`);
    if (el && document.activeElement && rootRef.current?.contains(document.activeElement)) el.focus();
    if (el) pendingFocus.current = null;
  });

  /** 畫在月曆上的任務：樂觀覆寫 + 拖曳預覽 */
  const calTasks = useMemo(() => {
    const pv = dnd.preview;
    if (!pv?.patch) return tasks;
    return tasks.map((t) => (t.id === pv.taskId ? withPatch(t, pv.patch!) : t));
  }, [tasks, dnd.preview]);
  const unscheduled = useMemo(() => tasks.filter(isUnscheduled), [tasks]);
  const weeks = useMemo(() => layoutWeeks(calTasks, range.weeks), [calTasks, range.weeks]);

  const doneIds = useMemo(
    () => new Set([...statusesById.values()].filter((s) => s.category === 'done').map((s) => s.id)),
    [statusesById],
  );

  const barStyle = useCallback(
    (t: Task): CSSProperties => {
      if (colorBy === 'status') {
        const s = statusesById.get(t.statusId);
        const tone = s ? statusTone(s) : 'todo';
        return {
          ['--bar' as string]: `var(--color-status-${tone})`,
          ['--bar-soft' as string]: `var(--color-status-${tone}-soft)`,
          ['--bar-text' as string]: `var(--color-status-${tone}-text)`,
        };
      }
      const v = tagVars(projectsById.get(t.projectId)?.color);
      return {
        ['--bar' as string]: v.color,
        ['--bar-soft' as string]: v.soft,
        ['--bar-text' as string]: v.text,
      };
    },
    [colorBy, statusesById, projectsById],
  );

  const describe = useCallback(
    (t: Task) => {
      const span = taskSpan(t);
      const parts = [t.title];
      if (span) parts.push(spanText(span));
      const due = dueStateText(dueState(t.dueDate, doneIds.has(t.statusId), today));
      if (due) parts.push(due);
      const status = statusesById.get(t.statusId)?.name;
      if (status) parts.push(status);
      const project = projectsById.get(t.projectId)?.name;
      if (project) parts.push(project);
      parts.push(t.assigneeId == null ? '未指派' : (usersById.get(t.assigneeId)?.displayName ?? '—'));
      return parts.join(' · ');
    },
    [doneIds, today, statusesById, projectsById, usersById],
  );

  const openDates = useCallback((task: Task, anchorEl: HTMLElement | null) => {
    if (anchorEl) setPopover({ task, anchor: anchorEl.getBoundingClientRect() });
  }, []);

  /** 色條 / 卡片的鍵盤操作：D 開啟改日期、Alt + 方向鍵移動日期 */
  const onBarKeyDown = (e: ReactKeyboardEvent<HTMLElement>, task: Task) => {
    if (e.key === 'd' || e.key === 'D') {
      if (e.ctrlKey || e.metaKey || e.altKey || !canEdit) return;
      e.preventDefault();
      openDates(task, e.currentTarget);
      return;
    }
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const delta = keyboardDelta(e.key);
    if (!delta || !canEdit) return;
    e.preventDefault();
    const patch = dragPatch(task, 'move', delta);
    if (!Object.keys(patch).length) return;
    pendingFocus.current = task.id;
    changeDates(task, patch);
  };

  const onPageKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || isEditableTarget(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      goPeriod(e.key === 'PageUp' ? -1 : 1);
    } else if (e.key === 't' || e.key === 'T') {
      e.preventDefault();
      goToday();
    }
  };

  const setSide = (open: boolean) => {
    setSideOpen(open);
    writeStorage(SIDE_KEY, open ? '1' : '0');
  };

  const maxLanes = mode === 'week' ? null : narrow ? 2 : wide ? 4 : 3;
  const title = rangeTitle(mode, range);

  const controls = (
    <ViewTabsActions>
      <div className="gantt-actions">
        <Select<ColorBy>
          className="tc-color-select"
          aria-label="色條顏色"
          options={(['project', 'status'] as const).map((c) => ({
            value: c,
            label: `顏色：${COLOR_BY_LABEL[c]}`,
          }))}
          value={colorBy}
          onChange={changeColor}
          align="end"
        />
        <div className="gantt-scale" role="group" aria-label="月 / 週">
          {CAL_MODES.map((m) => (
            <button key={m} type="button" aria-pressed={m === mode} onClick={() => changeMode(m)}>
              {CAL_MODE_LABEL[m]}
            </button>
          ))}
        </div>
      </div>
    </ViewTabsActions>
  );

  if (tasksQuery.isPending) {
    return (
      <div className="tc-page" aria-busy="true">
        {controls}
        <div className="tc-cal tc-skeleton" aria-label="載入中">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} height={96} />
          ))}
        </div>
      </div>
    );
  }
  if (tasksQuery.isError && !tasksQuery.data) {
    return (
      <div className="tc-page">
        {controls}
        <ErrorState error={tasksQuery.error} onRetry={() => tasksQuery.refetch()} />
      </div>
    );
  }
  if (tasks.length === 0) {
    return (
      <div className="tc-page">
        {controls}
        {hasActiveFilters(filters) ? (
          <NoFilterResults />
        ) : (
          <NoTasksYet icon="calendar" description="新增任務並設定到期日後，會出現在月曆上。" />
        )}
      </div>
    );
  }

  return (
    <div
      ref={rootRef}
      className="tc-page"
      onKeyDown={onPageKeyDown}
      data-dragging={dnd.drag ? dnd.drag.source.kind : undefined}
    >
      {controls}
      {saveError && (
        <Alert
          tone="danger"
          onClose={() => setSaveError(null)}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => changeDates(saveError.task, saveError.patch)}
            >
              重試
            </Button>
          }
        >
          無法更新「{saveError.task.title}」的日期，已還原（{saveError.message}）
        </Alert>
      )}

      {mobile && unscheduled.length > 0 && (
        <UnscheduledReminder
          tasks={unscheduled}
          open={remindOpen}
          onToggle={() => setRemindOpen((v) => !v)}
          limit={sideLimit}
          onShowMore={() => setSideLimit((n) => n + SIDE_PAGE)}
          editable={canEdit}
          describe={describe}
          barStyle={barStyle}
          onOpen={(t) => openTask(t.id)}
          onRequestDates={openDates}
        />
      )}

      <div className="tc-layout" data-side={sideIsOpen ? 'open' : 'closed'}>
        <section className="tc-cal" aria-label="任務月曆" data-mode={mode}>
          <div className="tc-head">
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              icon="chevronLeft"
              aria-label={mode === 'month' ? '上個月' : '上一週'}
              onClick={() => goPeriod(-1)}
            />
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              icon="chevronRight"
              aria-label={mode === 'month' ? '下個月' : '下一週'}
              onClick={() => goPeriod(1)}
            />
            <h2 className="tc-title" aria-live="polite">
              {title}
            </h2>
            <Button variant="secondary" size="sm" disabled={containsDay(range, today)} onClick={goToday}>
              今天
            </Button>
            <span className="tc-head-spacer" />
            {!sideIsOpen && !mobile && (
              <Button variant="secondary" size="sm" icon="inbox" onClick={() => setSide(true)}>
                未排程 <Badge count>{unscheduled.length}</Badge>
              </Button>
            )}
          </div>
          <div className="tc-scroll">
            <div className="tc-weekdays" aria-hidden="true">
              {WEEKDAY_LABELS.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>
            <div className="tc-weeks">
              {weeks.map((week) => (
                <WeekRow
                  key={week.weekStart}
                  week={week}
                  mode={mode}
                  month={range.month}
                  today={today}
                  maxLanes={expanded.has(week.weekStart) ? null : maxLanes}
                  expanded={expanded.has(week.weekStart)}
                  onToggleExpand={(open) =>
                    setExpanded((s) => {
                      const next = new Set(s);
                      if (open) next.add(week.weekStart);
                      else next.delete(week.weekStart);
                      return next;
                    })
                  }
                  drag={dnd.drag}
                  previewId={dnd.preview?.patch ? dnd.preview.taskId : null}
                  doneIds={doneIds}
                  editable={canEdit}
                  barStyle={barStyle}
                  describe={describe}
                  onPointerDown={dnd.start}
                  onOpen={(t) => {
                    if (!dnd.consumeClick()) openTask(t.id);
                  }}
                  onKeyDown={onBarKeyDown}
                />
              ))}
            </div>
          </div>
          <p className="tc-legend">
            <span className="tc-legend-item">
              <span className="tc-legend-swatch" data-due="overdue" />
              逾期
            </span>
            <span className="tc-legend-item">
              <span className="tc-legend-swatch" data-due="today" />
              今天到期
            </span>
            {canEdit && (
              <span>拖曳色條改日期，拖兩端改開始日 / 到期日；選取後按 D 改日期、Alt + 方向鍵移動</span>
            )}
          </p>
        </section>

        {sideIsOpen && (
          <UnscheduledPanel
            tasks={unscheduled}
            limit={sideLimit}
            onShowMore={() => setSideLimit((n) => n + SIDE_PAGE)}
            onClose={() => setSide(false)}
            editable={canEdit}
            drag={dnd.drag}
            describe={describe}
            barStyle={barStyle}
            onPointerDown={dnd.start}
            onOpen={(t) => {
              if (!dnd.consumeClick()) openTask(t.id);
            }}
            onRequestDates={openDates}
            onKeyDown={onBarKeyDown}
          />
        )}
      </div>

      {dnd.drag?.source.kind === 'schedule' && <DragGhost drag={dnd.drag} />}
      <div className="sr-only" aria-live="polite" data-testid="tc-live">
        {dnd.drag
          ? dnd.drag.overDate
            ? `目標 ${dayLabel(dnd.drag.overDate)}`
            : '不在月曆上，放開將取消'
          : announce}
      </div>

      {popover && (
        <DatePopover
          key={popover.task.id}
          state={popover}
          today={today}
          saving={update.isPending}
          onClose={() => setPopover(null)}
          onSave={(patch) => {
            const { task } = popover;
            setPopover(null);
            const changed: DatePatch = {};
            if (patch.startDate !== task.startDate) changed.startDate = patch.startDate;
            if (patch.dueDate !== task.dueDate) changed.dueDate = patch.dueDate;
            if (!Object.keys(changed).length) return;
            pendingFocus.current = task.id;
            changeDates(task, changed, { scheduled: isUnscheduled(task) });
          }}
        />
      )}
    </div>
  );
}

type BarHandlers = {
  editable: boolean;
  describe: (t: Task) => string;
  barStyle: (t: Task) => CSSProperties;
  onPointerDown: (e: ReactPointerEvent<HTMLElement>, source: DragSource) => void;
  onOpen: (t: Task) => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLElement>, t: Task) => void;
};

function WeekRow({
  week,
  mode,
  month,
  today,
  maxLanes,
  expanded,
  onToggleExpand,
  drag,
  previewId,
  doneIds,
  ...bar
}: BarHandlers & {
  week: WeekLayout<Task>;
  mode: CalMode;
  month: string | null;
  today: string;
  maxLanes: number | null;
  expanded: boolean;
  onToggleExpand: (open: boolean) => void;
  drag: CalDrag | null;
  previewId: number | null;
  doneIds: Set<number>;
}) {
  const v = visibleWeek(week, maxLanes);
  const canCollapse = expanded && mode === 'month';
  const lanes = Math.max(v.rows + (canCollapse ? 1 : 0), 1);
  const dayTasks = (col: number) => tasksOnDay(week, col).length;
  return (
    <div className="tc-week" style={{ ['--tc-rows' as string]: lanes }}>
      <div className="tc-week-bg">
        {week.days.map((day, col) => {
          const outside = month != null && day.slice(0, 7) !== month;
          const n = dayTasks(col);
          return (
            <div
              key={day}
              className="tc-day"
              data-cal-date={day}
              data-outside={outside || undefined}
              data-weekend={col >= 5 || undefined}
              data-today={day === today || undefined}
              data-over={drag?.overDate === day || undefined}
              aria-label={`${dayLabel(day)}，${n} 個任務`}
              role="group"
            >
              <span className="tc-day-num" aria-current={day === today ? 'date' : undefined}>
                {mode === 'week'
                  ? `週${WEEKDAY_LABELS[col]} ${monthDay(day)}`
                  : day.endsWith('-01')
                    ? monthDay(day)
                    : Number(day.slice(8, 10))}
              </span>
            </div>
          );
        })}
      </div>
      <div className="tc-lanes">
        {v.shown.map((seg) => (
          <CalBar
            key={`${seg.task.id}-${seg.col}`}
            seg={seg}
            today={today}
            done={doneIds.has(seg.task.statusId)}
            dragging={drag?.source.task.id === seg.task.id}
            preview={previewId === seg.task.id}
            {...bar}
          />
        ))}
        {v.hidden.map((n, col) =>
          n > 0 ? (
            <button
              key={`more-${col}`}
              type="button"
              className="tc-more"
              style={{ gridColumn: col + 1, gridRow: v.rows }}
              aria-label={`${dayLabel(week.days[col]!)} 另有 ${n} 個任務，展開這一週`}
              onClick={() => onToggleExpand(true)}
            >
              +{n} 更多
            </button>
          ) : null,
        )}
        {canCollapse && (
          <button
            type="button"
            className="tc-more"
            style={{ gridColumn: 7, gridRow: lanes }}
            onClick={() => onToggleExpand(false)}
          >
            收合
          </button>
        )}
      </div>
    </div>
  );
}

/** 一段色條（跨週的任務每週一段）；只有到期日 / 開始日的任務是一天的卡片 */
function CalBar({
  seg,
  today,
  done,
  dragging,
  preview,
  editable,
  describe,
  barStyle,
  onPointerDown,
  onOpen,
  onKeyDown,
}: BarHandlers & {
  seg: Segment<Task>;
  today: string;
  done: boolean;
  dragging: boolean;
  preview: boolean;
  editable: boolean;
}) {
  const t = seg.task;
  const due = dueState(t.dueDate, done, today);
  const showStartHandle = editable && !seg.continuesBefore;
  const showEndHandle = editable && !seg.continuesAfter;
  const endsOnDue = !seg.continuesAfter && seg.span.kind !== 'start';
  return (
    <button
      type="button"
      className="tc-bar"
      style={{ gridColumn: `${seg.col + 1} / span ${seg.len}`, gridRow: seg.lane + 1, ...barStyle(t) }}
      data-task-id={t.id}
      data-testid={`tc-bar-${t.id}`}
      data-start={t.startDate ?? undefined}
      data-due-date={t.dueDate ?? undefined}
      data-kind={seg.span.kind}
      data-cont-before={seg.continuesBefore || undefined}
      data-cont-after={seg.continuesAfter || undefined}
      data-done={done || undefined}
      data-due={due.tone === 'normal' ? undefined : due.tone}
      data-dragging={dragging || undefined}
      data-preview={preview || undefined}
      data-editable={editable || undefined}
      title={describe(t)}
      aria-label={`任務：${describe(t)}`}
      onPointerDown={(e) => onPointerDown(e, { kind: 'bar', task: t, mode: 'move' })}
      onClick={() => onOpen(t)}
      onKeyDown={(e) => onKeyDown(e, t)}
    >
      {seg.span.kind === 'start' && <span className="tc-bar-tag">開始</span>}
      <span className="tc-bar-title">{t.title}</span>
      {endsOnDue && due.tone !== 'normal' && (
        <span className="ui-due tc-bar-due" data-due={due.tone} aria-hidden="true">
          <Icon name={due.tone === 'overdue' ? 'alertCircle' : 'clock'} size={12} />
        </span>
      )}
      {showStartHandle && (
        <span
          className="tc-handle tc-handle--start"
          data-testid={`tc-handle-start-${t.id}`}
          aria-hidden="true"
          onPointerDown={(e) => onPointerDown(e, { kind: 'bar', task: t, mode: 'start' })}
        />
      )}
      {showEndHandle && (
        <span
          className="tc-handle tc-handle--end"
          data-testid={`tc-handle-end-${t.id}`}
          aria-hidden="true"
          onPointerDown={(e) => onPointerDown(e, { kind: 'bar', task: t, mode: 'end' })}
        />
      )}
    </button>
  );
}

function UnscheduledPanel({
  tasks,
  limit,
  onShowMore,
  onClose,
  editable,
  drag,
  describe,
  barStyle,
  onPointerDown,
  onOpen,
  onRequestDates,
  onKeyDown,
}: BarHandlers & {
  tasks: Task[];
  limit: number;
  onShowMore: () => void;
  onClose: () => void;
  drag: CalDrag | null;
  onRequestDates: (t: Task, anchor: HTMLElement | null) => void;
}) {
  const shown = tasks.slice(0, limit);
  return (
    <aside className="tc-side" aria-label="未排程任務">
      <div className="tc-side-head">
        <span className="tc-side-title">
          未排程 <Badge count>{tasks.length}</Badge>
        </span>
        <Button variant="ghost" size="sm" iconOnly icon="x" aria-label="收合未排程" onClick={onClose} />
      </div>
      <p className="tc-side-desc">
        {editable ? '拖到月曆上的某一天即設定到期日' : '還沒有開始日與到期日的任務'}
      </p>
      {tasks.length === 0 ? (
        <p className="tc-side-empty">沒有未排程的任務</p>
      ) : (
        <ul className="tc-side-list">
          {shown.map((t) => (
            <li key={t.id}>
              <div
                className="tc-side-item"
                data-testid={`tc-unscheduled-${t.id}`}
                data-task-id={t.id}
                data-dragging={drag?.source.task.id === t.id || undefined}
                data-editable={editable || undefined}
                style={barStyle(t)}
                role="button"
                tabIndex={0}
                title={describe(t)}
                aria-label={`未排程任務：${describe(t)}`}
                onPointerDown={(e) => onPointerDown(e, { kind: 'schedule', task: t })}
                onClick={() => onOpen(t)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpen(t);
                    return;
                  }
                  onKeyDown(e, t);
                }}
              >
                <span className="tc-side-dot" aria-hidden="true" />
                <span className="tc-side-text">{t.title}</span>
                {editable && (
                  <Button
                    variant="ghost"
                    size="sm"
                    iconOnly
                    icon="calendar"
                    className="tc-side-date"
                    aria-label={`排入日期：${t.title}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRequestDates(t, e.currentTarget);
                    }}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {tasks.length > shown.length && (
        <Button variant="ghost" size="sm" onClick={onShowMore}>
          再顯示 {Math.min(SIDE_PAGE, tasks.length - shown.length)} 筆（共 {tasks.length} 筆）
        </Button>
      )}
    </aside>
  );
}

/**
 * 手機的未排程提醒：月曆上方一條「還有 N 件沒排日期」，點開是清單。
 * 拖曳在手機不好用，所以每一列直接放一顆「排入日期」按鈕（開啟與桌面版相同的日期面板）。
 * 沒有未排程的任務時整條不顯示。
 */
function UnscheduledReminder({
  tasks,
  open,
  onToggle,
  limit,
  onShowMore,
  editable,
  describe,
  barStyle,
  onOpen,
  onRequestDates,
}: {
  tasks: Task[];
  open: boolean;
  onToggle: () => void;
  limit: number;
  onShowMore: () => void;
  editable: boolean;
  describe: (t: Task) => string;
  barStyle: (t: Task) => CSSProperties;
  onOpen: (t: Task) => void;
  onRequestDates: (t: Task, anchor: HTMLElement | null) => void;
}) {
  const listId = useId();
  const shown = tasks.slice(0, limit);
  return (
    <section className="tc-remind" aria-label="未排程任務" data-open={open || undefined}>
      <button
        type="button"
        className="tc-remind-toggle"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        data-testid="tc-remind"
        onClick={onToggle}
      >
        <Icon name="calendar" />
        <span className="tc-remind-text">
          還有 <b>{tasks.length}</b> 件沒排日期
        </span>
        <span className="tc-remind-action">{open ? '收起' : '看清單'}</span>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} />
      </button>
      {open && (
        <div id={listId} className="tc-remind-body">
          <p className="tc-remind-desc">
            {editable
              ? '這些任務還沒有開始日與到期日，排了日期才會出現在月曆上。'
              : '這些任務還沒有開始日與到期日。'}
          </p>
          <ul className="tc-remind-list">
            {shown.map((t) => (
              <li
                key={t.id}
                className="tc-remind-item"
                style={barStyle(t)}
                data-testid={`tc-remind-item-${t.id}`}
              >
                <button
                  type="button"
                  className="tc-remind-open"
                  aria-label={`開啟任務：${describe(t)}`}
                  onClick={() => onOpen(t)}
                >
                  <span className="tc-side-dot" aria-hidden="true" />
                  <span className="tc-remind-title">{t.title}</span>
                </button>
                {editable && (
                  <Button
                    variant="secondary"
                    icon="calendar"
                    className="tc-remind-date"
                    aria-label={`排入日期：${t.title}`}
                    onClick={(e) => onRequestDates(t, e.currentTarget)}
                  >
                    排入日期
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {tasks.length > shown.length && (
            <Button variant="ghost" className="tc-remind-more" onClick={onShowMore}>
              再顯示 {Math.min(SIDE_PAGE, tasks.length - shown.length)} 筆（共 {tasks.length} 筆）
            </Button>
          )}
        </div>
      )}
    </section>
  );
}

/** 從未排程拖出時跟著指標的小標籤 */
function DragGhost({ drag }: { drag: CalDrag }) {
  return (
    <div className="tc-ghost" style={{ left: drag.x + 12, top: drag.y + 8 }} aria-hidden="true">
      {drag.source.task.title}
      {drag.overDate && <span className="tc-ghost-date">{monthDay(drag.overDate)} 到期</span>}
    </div>
  );
}
