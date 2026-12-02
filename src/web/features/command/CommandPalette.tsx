import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router';
import type { Task } from '../../../shared/tasks.ts';
import { useCurrentUser, useMe } from '../../lib/auth.ts';
import { dueAttrs } from '../../lib/dates.ts';
import { emptyFilters } from '../../lib/filters.ts';
import { todayString } from '../../lib/format.ts';
import {
  useCreateTask,
  useProjectsById,
  useStatuses,
  useStatusesById,
  useTasks,
  useUsers,
  useUsersById,
} from '../../lib/hooks.ts';
import { openTask } from '../../lib/openTask.ts';
import { dueChipText, pickDefaultProject, planQuickCreate } from '../../lib/quickParse.ts';
import { notifyTaskCreated, quoteName } from '../../lib/toast.ts';
import { useTaskFilters } from '../../lib/useTaskFilters.ts';
import { NAV_ENTRIES } from '../../shell/nav.ts';
import { Icon, Kbd, StatusBadge } from '../../ui/index.ts';
import { parseTitle } from '../tasks/model.ts';
import { rememberLastProject, useLastProject } from '../tasks/quickAddPrefs.ts';
import {
  dueHint,
  highlight,
  matchesHelp,
  navPages,
  normalizeQuery,
  rankPages,
  rankTasks,
  type DueHint,
} from './model.ts';
import { closePalette, openHelp, PALETTE_ATTR, takeReturnFocus, useCommandState } from './store.ts';
import '../../ui/date.css';
import './command.css';

/*
 * 命令面板（Ctrl+K；docs/design/ui-b-p6.md）。
 * <dialog class="cmdk"> + showModal：Esc／點遮罩／執行後關閉，關閉後焦點回到開啟前的位置。
 * 任務：用前端已有的任務清單（與各頁共用快取）在本地比對、排序；前往：shell/nav.ts 依權限過濾；
 * 動作：新增任務（預設指派給自己；看得懂開頭或結尾的日期、@人、#專案，同頂欄快速新增）、快捷鍵說明。
 * 鍵盤：↑↓ 移動（頭尾相接）、Enter 執行、Esc 關閉；中文輸入法組字中的 Enter 不執行。
 */

type GroupKey = 'tasks' | 'actions' | 'pages';

type Item = {
  key: string;
  /** 螢幕閱讀器念的完整名稱 */
  label: string;
  className: string;
  content: ReactNode;
  run: () => void;
};

type Group = { key: GroupKey; label: string; items: Item[]; note?: string };

const GROUP_LABELS: Record<GroupKey, string> = { tasks: '任務', actions: '動作', pages: '前往' };

function Highlighted({ text, query }: { text: string; query: string }) {
  return <>{highlight(text, query).map((s, i) => (s.hit ? <mark key={i}>{s.text}</mark> : s.text))}</>;
}

function DueNote({ due, hint }: { due: string; hint: DueHint }) {
  // 顏色沿用全站的到期日語意（逾期 / 今天到期）
  const { note: _note, title: _title, ...attrs } = dueAttrs(due, false);
  return <span {...attrs}>{hint.text}</span>;
}

/** 面板內容（只在開著時掛載，平常不多掛任務清單的查詢） */
function PaletteBody({ nonce, onClose }: { nonce: number; onClose: (after?: () => void) => void }) {
  const navigate = useNavigate();
  const me = useCurrentUser();
  // capabilities 陣列的參照由 react-query 維持穩定，可直接當 useMemo 的依賴
  const capList = useMe().data?.capabilities;
  const caps = useMemo(() => new Set<string>(capList ?? []), [capList]);
  const canCreate = caps.has('tasks.edit');
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const composing = useRef(false);
  const uid = useId();
  const listId = `${uid}-list`;
  const hintId = `${uid}-hint`;
  const optionId = (key: string) => `${uid}-opt-${key}`;

  const [input, setInput] = useState('');
  // 選取位置跟著「當時的輸入」記：輸入一變就回到預設的第一筆
  const [sel, setSel] = useState<{ q: string; index: number }>({ q: '', index: 0 });
  const query = normalizeQuery(input);

  const tasksQuery = useTasks(emptyFilters());
  const tasks = tasksQuery.data;
  const tasksLoading = tasks === undefined && !tasksQuery.isError;
  const statuses = useStatuses().data;
  const statusesById = useStatusesById();
  const usersById = useUsersById();
  const projectsById = useProjectsById();
  const { mutateAsync: createTask } = useCreateTask();
  const { filters } = useTaskFilters();
  const today = todayString();
  // 新增任務的解析（lib/quickParse.ts，與頂欄快速新增同一套）：可指派的成員、可用的專案、上次使用的專案
  const users = useUsers().data;
  const members = useMemo(() => (users ?? []).filter((u) => u.isActive), [users]);
  const liveProjects = useMemo(() => [...projectsById.values()].filter((p) => !p.isArchived), [projectsById]);
  const lastProject = useLastProject();

  // 已開著又按 Ctrl+K：焦點拉回輸入框並全選
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, [nonce]);

  const doneIds = useMemo(
    () => new Set((statuses ?? []).filter((s) => s.category === 'done').map((s) => s.id)),
    [statuses],
  );

  const pages = useMemo(() => navPages(NAV_ENTRIES, caps), [caps]);

  const groups = useMemo<Group[]>(() => {
    const assigneeName = (t: Task) =>
      t.assigneeId == null ? '未指派' : (usersById.get(t.assigneeId)?.displayName ?? '—');

    const found = rankTasks(tasks, query, {
      doneStatusIds: doneIds,
      meId: me?.id ?? null,
      extraText: (t) =>
        [
          assigneeName(t),
          projectsById.get(t.projectId)?.name ?? '',
          statusesById.get(t.statusId)?.name ?? '',
        ].join(' '),
    });
    const taskItems: Item[] = found.items.map((t) => {
      const done = doneIds.has(t.statusId);
      const hint = dueHint(t.dueDate, done, today);
      const who = assigneeName(t);
      const statusName = statusesById.get(t.statusId)?.name ?? '';
      return {
        key: `t-${t.id}`,
        label: [`任務 #${t.id} ${t.title}`, statusName, who, hint?.text].filter(Boolean).join('，'),
        className: 'cmdk-item cmdk-item--task',
        content: (
          <>
            <StatusBadge statusId={t.statusId} className="cmdk-status" />
            <span className="cmdk-item-title">
              <Highlighted text={t.title} query={query} />
            </span>
            <span className="cmdk-item-meta">
              <span className="cmdk-item-id">#{t.id}</span>
              <span>{who}</span>
              {hint && t.dueDate && <DueNote due={t.dueDate} hint={hint} />}
            </span>
          </>
        ),
        run: () => onClose(() => openTask(t.id)),
      };
    });
    if (found.total > found.items.length)
      taskItems.push({
        key: 'all-tasks',
        label: `在清單查看全部 ${found.total} 筆符合的任務`,
        className: 'cmdk-item cmdk-item--link',
        content: (
          <>
            <Icon name="list" className="cmdk-item-icon" />
            <span className="cmdk-item-title">在清單查看全部 {found.total} 筆</span>
            <span className="cmdk-item-meta">任務清單</span>
          </>
        ),
        run: () => onClose(() => void navigate(`/tasks/list?q=${encodeURIComponent(input.trim())}`)),
      });

    const actionItems: Item[] = [];
    // 輸入明顯是在找說明（?、快捷鍵、shortcut…）時，「快捷鍵說明」排在「新增任務」之前
    const helpItem: Item | null = matchesHelp(query)
      ? {
          key: 'help',
          label: '快捷鍵說明',
          className: 'cmdk-item cmdk-item--action',
          content: (
            <>
              <Icon name="info" className="cmdk-item-icon" />
              <span className="cmdk-item-title">快捷鍵說明</span>
              <span className="cmdk-item-meta" aria-hidden="true">
                <Kbd>?</Kbd>
              </span>
            </>
          ),
          run: () => onClose(openHelp),
        }
      : null;
    if (helpItem) actionItems.push(helpItem);
    // 與頂欄快速新增同一套解析：開頭或結尾的日期、@人、#專案。面板沒有標籤可以點，
    // 所以不唯一的 @ / # 留在標題、只打了日期時整句當標題（planQuickCreate）
    const plan = planQuickCreate(input, { today, members, projects: liveProjects, meId: me?.id });
    const title = parseTitle(plan.title);
    if (query && canCreate && me && title.ok) {
      const name = quoteName(title.value, 30);
      const other = plan.assignee && plan.assignee.id !== me.id ? plan.assignee : null;
      const notes = [
        plan.dueDate && `到期 ${dueChipText(plan.dueDate, today)}`,
        other ? `指派給 ${other.displayName}` : '指派給我',
        plan.project && `專案 ${plan.project.name}`,
      ].filter((s): s is string => !!s);
      actionItems.push({
        key: 'create',
        label: `新增任務${name}，${notes.join('，')}`,
        className: 'cmdk-item cmdk-item--action',
        content: (
          <>
            <Icon name="plus" className="cmdk-item-icon" />
            <span className="cmdk-item-title">新增任務{name}</span>
            <span className="cmdk-item-meta">{notes.join(' · ')}</span>
          </>
        ),
        run: () =>
          onClose(() => {
            // 專案預設同頂欄快速新增：#專案 → 頁面的專案篩選 → 上次使用的專案 → 後端預設
            const projectId =
              plan.project?.id ??
              pickDefaultProject({
                filterProjectIds: filters.project,
                lastProjectId: lastProject,
                availableIds: liveProjects.length ? new Set(liveProjects.map((p) => p.id)) : null,
              })?.id;
            // 面板此時已關閉（元件卸載），mutate 的單次回呼不會被呼叫，所以用 promise 接結果；
            // 失敗由全域的寫入失敗 toast 處理（含重試）
            createTask({
              title: title.value,
              assigneeId: plan.assignee?.id ?? me.id,
              ...(plan.dueDate && { dueDate: plan.dueDate }),
              ...(projectId !== undefined && { projectId }),
            }).then(
              (task) => {
                rememberLastProject(task.projectId);
                notifyTaskCreated(task, openTask);
              },
              () => undefined,
            );
          }),
      });
    }
    const rankedPages = rankPages(pages, query);
    const pageItems: Item[] = rankedPages.items.map((p) => ({
      key: `p-${p.key}`,
      label: `前往 ${p.group ? `${p.group} › ` : ''}${p.label}${p.hint ? `（快捷鍵 ${p.hint.replace(' ', ' 然後 ')}）` : ''}`,
      className: 'cmdk-item cmdk-item--link',
      content: (
        <>
          <Icon name={p.icon} className="cmdk-item-icon" />
          <span className="cmdk-item-title">
            {p.group && <span className="cmdk-item-group">{p.group} › </span>}
            <Highlighted text={p.label} query={query} />
          </span>
          {p.hint && (
            <span className="cmdk-item-meta" aria-hidden="true">
              {p.hint.split(' ').map((k, i) => (
                <Kbd key={i}>{k}</Kbd>
              ))}
            </span>
          )}
        </>
      ),
      run: () => onClose(() => void navigate(p.to)),
    }));

    const taskGroup: Group = {
      key: 'tasks',
      label: GROUP_LABELS.tasks,
      items: taskItems,
      note: tasksQuery.isError
        ? '任務載入失敗，請稍後再試'
        : tasksLoading
          ? '載入任務中…'
          : taskItems.length === 0
            ? '沒有符合的任務'
            : undefined,
    };
    const actionGroup: Group = { key: 'actions', label: GROUP_LABELS.actions, items: actionItems };
    const pageGroup: Group = { key: 'pages', label: GROUP_LABELS.pages, items: pageItems };

    if (!query) return [pageGroup, actionGroup].filter((g) => g.items.length > 0);
    // 排列：任務 → 動作 → 前往（同提案示意）。兩個例外讓 Enter 落在比較可能想要的那一筆：
    // 1. 頁面名稱完全相同或開頭相同（例如打「看板」）→「前往」排最前面，Enter 直接跳頁
    // 2. 沒有符合的任務但有符合的頁面（例如打 kanban）→「前往」排在「新增任務」之前，不會誤建任務
    const pagesFirst = rankedPages.best != null && rankedPages.best <= 1;
    const ordered = pagesFirst
      ? [pageGroup, taskGroup, actionGroup]
      : taskItems.length === 0
        ? [taskGroup, pageGroup, actionGroup]
        : [taskGroup, actionGroup, pageGroup];
    return ordered.filter((g) => g.items.length > 0 || g.key === 'tasks');
  }, [
    tasks,
    tasksLoading,
    tasksQuery.isError,
    query,
    input,
    doneIds,
    me,
    canCreate,
    usersById,
    projectsById,
    statusesById,
    today,
    pages,
    filters.project,
    members,
    liveProjects,
    lastProject,
    createTask,
    navigate,
    onClose,
  ]);

  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  // 任務還在載入時，第一筆若是「新增任務」就先不預選，避免 Enter 太快而誤建任務
  const defaultIndex = tasksLoading && flat[0]?.key === 'create' ? -1 : 0;
  const current =
    flat.length === 0 ? -1 : sel.q === query ? Math.min(sel.index, flat.length - 1) : defaultIndex;
  const activeItem = current >= 0 ? flat[current] : undefined;
  const activeKey = activeItem?.key;

  // 選中的那一筆捲進可視範圍
  useEffect(() => {
    if (!activeKey) return;
    document.getElementById(`${uid}-opt-${activeKey}`)?.scrollIntoView({ block: 'nearest' });
  }, [activeKey, uid]);

  const move = (index: number) => setSel({ q: query, index });

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // 輸入法組字中：方向鍵、Enter 都交給輸入法（Safari 的組字 Enter 以 keyCode 229 辨識）
    if (e.nativeEvent.isComposing || e.keyCode === 229 || composing.current) return;
    const n = flat.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (n === 0) return;
      if (current < 0) move(e.key === 'ArrowDown' ? 0 : n - 1);
      else move((current + (e.key === 'ArrowDown' ? 1 : -1) + n) % n);
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      if (n === 0) return;
      const step = e.key === 'PageDown' ? 5 : -5;
      move(Math.max(0, Math.min(n - 1, Math.max(current, 0) + step)));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      activeItem?.run();
    }
  };

  const resultText = !query ? '' : flat.length === 0 ? `找不到「${input.trim()}」` : `${flat.length} 個結果`;

  let index = 0;
  return (
    <>
      <div className="cmdk-input-row">
        <Icon name="search" className="cmdk-input-icon" />
        <input
          ref={inputRef}
          className="cmdk-input"
          type="text"
          role="combobox"
          aria-label="搜尋任務或跳到頁面"
          aria-expanded={flat.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-activedescendant={activeKey ? optionId(activeKey) : undefined}
          aria-describedby={hintId}
          placeholder="搜尋任務，或輸入頁面名稱…"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          maxLength={200}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={onKeyDown}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={() => (composing.current = false)}
        />
        <span className="cmdk-esc" aria-hidden="true">
          <Kbd>Esc</Kbd> 關閉
        </span>
      </div>
      <span id={hintId} className="sr-only">
        上下方向鍵選擇，Enter 執行，Esc 關閉
      </span>
      <div ref={listRef} className="cmdk-list" id={listId} role="listbox" aria-label="搜尋結果">
        {groups.map((g) => {
          const labelId = `${uid}-g-${g.key}`;
          return (
            <div key={g.key} className="cmdk-group" role="group" aria-labelledby={labelId}>
              <div className="cmdk-group-label" id={labelId}>
                {g.label}
              </div>
              {g.note && <div className="cmdk-group-note">{g.note}</div>}
              {g.items.map((it) => {
                const i = index++;
                const selected = i === current;
                return (
                  <div
                    key={it.key}
                    id={optionId(it.key)}
                    className={it.className}
                    role="option"
                    aria-selected={selected}
                    aria-label={it.label}
                    onMouseMove={() => {
                      if (!selected) move(i);
                    }}
                    // 不讓點擊搶走輸入框的焦點
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={it.run}
                  >
                    {it.content}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="sr-only" role="status" aria-live="polite">
        {resultText}
      </div>
      <div className="cmdk-foot">
        <span className="cmdk-foot-hints" aria-hidden="true">
          <span>
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> 選擇
          </span>
          <span>
            <Kbd>Enter</Kbd> 執行
          </span>
        </span>
        <button type="button" className="cmdk-foot-help" onClick={() => onClose(openHelp)}>
          <Kbd>?</Kbd> 快捷鍵說明
        </button>
      </div>
    </>
  );
}

/** 面板本體：跟著 store 開關；由 CommandHost 掛在外框（AppShell） */
export function CommandPalette() {
  const { palette: open, nonce } = useCommandState();
  const ref = useRef<HTMLDialogElement>(null);

  /** 關閉並把焦點送回開啟前的位置；after 在焦點歸位後才做（openTask 才記得住正確的返回點） */
  const close = useCallback((after?: () => void) => {
    const el = ref.current;
    if (el?.open) el.close();
    const back = takeReturnFocus();
    if (back?.isConnected) back.focus();
    closePalette();
    after?.();
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal();
    else if (!open && el.open) close();
  }, [open, close]);

  return (
    <dialog
      ref={ref}
      className="cmdk"
      aria-label="搜尋或跳到"
      {...{ [PALETTE_ATTR]: '' }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        // 點在 <dialog> 本身（遮罩）才關
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        const inside =
          e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
        if (!inside) close();
      }}
    >
      {open && <PaletteBody nonce={nonce} onClose={close} />}
    </dialog>
  );
}
