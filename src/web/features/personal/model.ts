import type { InboxItem } from '../../../shared/notifications.ts';
import type { PersonalItem, PersonalStatus } from '../../../shared/personal.ts';
import type { Status } from '../../../shared/projects.ts';
import type { Task } from '../../../shared/tasks.ts';
import { addDaysYmd, diffDays, formatShortYmd, parseYmd, weekdayLabel } from '../../lib/dates.ts';
import { todayString } from '../../lib/format.ts';

/** 任務是否已完成（狀態 category = done） */
export const isDoneTask = (task: Task, statuses: Map<number, Status>) =>
  statuses.get(task.statusId)?.category === 'done';

/* ── 我的工作：依時間分組（docs/design/ui-b-p2.md §2） ─────────────────────── */

export type AgendaBucket = 'overdue' | 'today' | 'week' | 'later' | 'none';

export const AGENDA_BUCKETS: readonly AgendaBucket[] = ['overdue', 'today', 'week', 'later', 'none'];

export const BUCKET_LABEL: Record<AgendaBucket, string> = {
  overdue: '逾期',
  today: '今天',
  week: '本週',
  later: '之後',
  none: '沒有日期',
};

/** 每組預設顯示的筆數；超過的收在「另外 N 件…」後面（逾期與今天一律全部顯示） */
export const BUCKET_LIMIT: Record<AgendaBucket, number> = {
  overdue: Infinity,
  today: Infinity,
  week: 7,
  later: 3,
  none: 3,
};

/**
 * 本週的最後一天（週日）。全站以週一為一週的開始（月曆、日期選擇器相同），
 * 所以週日當天「本週」只剩今天，週一的事算「之後」。
 * 以本地日期運算（lib/dates.ts），不經過 UTC，不受時區影響。
 */
export function weekEndOf(today: string): string {
  const d = parseYmd(today);
  if (!d) return today;
  const dow = d.getDay(); // 0 = 週日
  return dow === 0 ? today : addDaysYmd(today, 7 - dow);
}

/** 日期落在哪一組；null = 沒有日期 */
export function bucketOf(date: string | null, today: string): AgendaBucket {
  if (!date) return 'none';
  if (date < today) return 'overdue';
  if (date === today) return 'today';
  return date <= weekEndOf(today) ? 'week' : 'later';
}

export type AgendaDate = {
  /** 用來分組與排序的日期 */
  date: string;
  /** due = 到期日；start = 只有開始日（沒有到期日） */
  kind: 'due' | 'start';
};

/**
 * 任務用哪一天分組：
 * - 有到期日：一律看到期日（開始日不影響）。
 * - 只有開始日：還沒開始 → 看開始日；已經開始 → 算今天（沒有期限所以不會「逾期」，但已經可以做了）。
 * - 兩個都沒有：null（沒有日期）。
 */
export function taskAgendaDate(task: Pick<Task, 'startDate' | 'dueDate'>, today: string): AgendaDate | null {
  if (task.dueDate) return { date: task.dueDate, kind: 'due' };
  if (task.startDate) return { date: task.startDate < today ? today : task.startDate, kind: 'start' };
  return null;
}

export type AgendaEntry =
  | { kind: 'task'; key: string; task: Task; when: AgendaDate | null; bucket: AgendaBucket }
  | { kind: 'todo'; key: string; todo: PersonalItem; when: AgendaDate | null; bucket: AgendaBucket };

export type AgendaGroup = { bucket: AgendaBucket; label: string; entries: AgendaEntry[] };

/** 同組內：日期近→遠；同一天任務在前、個人待辦在後；任務依 id、待辦依自己排的順序 */
function byAgendaOrder(a: AgendaEntry, b: AgendaEntry): number {
  const da = a.when?.date ?? '';
  const db = b.when?.date ?? '';
  if (da !== db) return da < db ? -1 : 1;
  if (a.kind === 'task' && b.kind === 'task') return a.task.id - b.task.id;
  if (a.kind === 'todo' && b.kind === 'todo')
    return a.todo.sortOrder - b.todo.sortOrder || a.todo.id - b.todo.id;
  return a.kind === 'task' ? -1 : 1;
}

/**
 * 把「指派給這位成員、還沒完成的任務」和「還在進行的個人待辦」排進同一張清單，依時間分成五組。
 * - 任務：已完成（狀態類別 done）不列。
 * - 個人待辦：只列「待處理 / 進行中」；延後、取消、完成留在個人待辦卡片裡。
 * 回傳固定五組（依 AGENDA_BUCKETS 的順序，可能是空的）。
 */
export function buildAgenda(
  tasks: readonly Task[],
  todos: readonly PersonalItem[],
  statuses: Map<number, Status>,
  today: string,
): AgendaGroup[] {
  const entries: AgendaEntry[] = [];
  for (const task of tasks) {
    if (isDoneTask(task, statuses)) continue;
    const when = taskAgendaDate(task, today);
    entries.push({
      kind: 'task',
      key: `task-${task.id}`,
      task,
      when,
      bucket: bucketOf(when?.date ?? null, today),
    });
  }
  for (const todo of todos) {
    if (todo.status !== 'todo' && todo.status !== 'doing') continue;
    const when: AgendaDate | null = todo.dueDate ? { date: todo.dueDate, kind: 'due' } : null;
    entries.push({ kind: 'todo', key: `todo-${todo.id}`, todo, when, bucket: bucketOf(todo.dueDate, today) });
  }
  return AGENDA_BUCKETS.map((bucket) => ({
    bucket,
    label: BUCKET_LABEL[bucket],
    entries: entries.filter((e) => e.bucket === bucket).sort(byAgendaOrder),
  }));
}

/** 已完成的任務（勾選「顯示已完成」時列在最後一組）：最近更新的在前 */
export function doneTasks(tasks: readonly Task[], statuses: Map<number, Status>): Task[] {
  return tasks.filter((t) => isDoneTask(t, statuses)).sort((a, b) => b.updatedAt - a.updatedAt);
}

/** 一組裡要顯示的列與收起來的筆數 */
export function visibleEntries<T>(
  entries: readonly T[],
  limit: number,
  expanded: boolean,
): { shown: T[]; hidden: number } {
  if (expanded || entries.length <= limit) return { shown: [...entries], hidden: 0 };
  return { shown: entries.slice(0, limit), hidden: entries.length - limit };
}

export type AgendaCounts = {
  /** 清單上的總筆數 */
  total: number;
  today: number;
  overdue: number;
  /** 被前置任務擋住、而且不在「逾期 / 今天」裡的任務數（摘要的「另有 K 件…」） */
  waiting: number;
};

/** 被前置任務擋住（isBlocked 由 GET /api/tasks 附帶；舊快取或樂觀暫存列沒有時視為沒有） */
export const isWaitingTask = (t: Task) => (t as Task & { isBlocked?: boolean }).isBlocked === true;

export function agendaCounts(groups: readonly AgendaGroup[]): AgendaCounts {
  const count = (b: AgendaBucket) => groups.find((g) => g.bucket === b)?.entries.length ?? 0;
  let waiting = 0;
  let total = 0;
  for (const g of groups) {
    total += g.entries.length;
    if (g.bucket === 'overdue' || g.bucket === 'today') continue;
    waiting += g.entries.filter((e) => e.kind === 'task' && isWaitingTask(e.task)).length;
  }
  return { total, today: count('today'), overdue: count('overdue'), waiting };
}

/**
 * 頁首的一行摘要：「今天有 N 件要做，M 件已經逾期。另有 K 件在等前置任務完成。」
 * 數字為 0 的子句省略；全部為 0 時給一句平和的話（語氣不催促、不比較，docs/product-principles.md）。
 * name：檢視其他成員時的名字（null = 自己）。
 */
export function summaryText(c: AgendaCounts, name: string | null = null): string {
  const who = name == null ? '' : `${name} `;
  const parts: string[] = [];
  if (c.today > 0 && c.overdue > 0) parts.push(`${who}今天有 ${c.today} 件要做，${c.overdue} 件已經逾期。`);
  else if (c.today > 0) parts.push(`${who}今天有 ${c.today} 件要做。`);
  else if (c.overdue > 0) parts.push(`${who}有 ${c.overdue} 件已經逾期。`);
  if (c.waiting > 0)
    parts.push(
      parts.length ? `另有 ${c.waiting} 件在等前置任務完成。` : `${who}有 ${c.waiting} 件在等前置任務完成。`,
    );
  if (parts.length) return parts.join('');
  if (c.total === 0) return name == null ? '目前沒有排給你的事。' : `目前沒有排給 ${name} 的事。`;
  return name == null ? '今天沒有到期的事，照自己的步調來就好。' : `${name} 今天沒有到期的事。`;
}

/**
 * 列上的日期文字：今天 / 明天 / 昨天；本週內其餘的日子寫「週四」；再遠或更早寫 12/08（跨年帶年份）。
 */
export function agendaDateText(date: string, today: string): string {
  const n = diffDays(today, date);
  if (n === 0) return '今天';
  if (n === 1) return '明天';
  if (n === -1) return '昨天';
  if (date > today && date <= weekEndOf(today)) return weekdayLabel(date);
  return formatShortYmd(date, today);
}

/** 頁首的今天：「12/2 週三」 */
export function todayHeading(today: string): string {
  const d = parseYmd(today);
  return d ? `${d.getMonth() + 1}/${d.getDate()} ${weekdayLabel(today)}` : today;
}

const bySortOrder = (a: Status, b: Status) => a.sortOrder - b.sortOrder || a.id - b.id;

/** 一鍵完成用的狀態：排序最前面的「完成類」狀態；沒有就不提供完成圈 */
export function completionStatus(statuses: Iterable<Status>): Status | undefined {
  return [...statuses].filter((s) => s.category === 'done').sort(bySortOrder)[0];
}

/** 取消完成時回到的狀態：排序最前面的非完成類狀態 */
export function reopenStatus(statuses: Iterable<Status>): Status | undefined {
  return [...statuses].filter((s) => s.category !== 'done').sort(bySortOrder)[0];
}

/* ── 等我回覆（docs/design/ui-b-p2.md §5） ─────────────────────── */

/**
 * 「等我回覆」的候選：還沒讀的「提到你」通知（新→舊），同一個任務只留最新的一則。
 * 之後再用 hasRepliedSince 去掉已經回過話的。
 */
export function mentionCandidates(items: readonly InboxItem[]): InboxItem[] {
  const seen = new Set<number>();
  const out: InboxItem[] = [];
  for (const it of [...items].sort((a, b) => b.id - a.id)) {
    if (it.event !== 'mentioned' || it.readAt != null || it.taskId == null) continue;
    if (seen.has(it.taskId)) continue;
    seen.add(it.taskId);
    out.push(it);
  }
  return out;
}

type CommentLike = { authorId: number | null; createdAt: number; deletedAt?: number | null };
type ThreadLike = CommentLike & { replies?: readonly CommentLike[] };

/** 被提到之後，我在同一個任務的討論裡有沒有再留言（有 = 已經回覆，不用再列在「等我回覆」） */
export function hasRepliedSince(threads: readonly ThreadLike[], meId: number, since: number): boolean {
  const mine = (c: CommentLike) => c.authorId === meId && c.deletedAt == null && c.createdAt > since;
  return threads.some((t) => mine(t) || (t.replies ?? []).some(mine));
}

/** 到期日顯示：同年 MM/DD、跨年 YYYY/MM/DD、無則「—」；逾期只對未完成標示 */
export function dueLabel(
  due: string | null,
  done: boolean,
  now: number = Date.now(),
): { text: string; overdue: boolean } {
  if (!due) return { text: '—', overdue: false };
  const today = todayString(now);
  const [y, m, d] = due.split('-');
  const text = y === today.slice(0, 4) ? `${m}/${d}` : `${y}/${m}/${d}`;
  return { text, overdue: !done && due < today };
}

/** 區塊標題 / 空狀態文案（檢視他人時把「你 / 我」換成成員名稱） */
export function sectionText(name: string | null) {
  return name == null
    ? {
        work: '我的工作',
        pinned: '我標記的',
        todos: '個人待辦',
        workEmpty: '目前沒有排給你的事',
        pinnedEmpty: '還沒有標記的任務',
        todosEmpty: '寫下第一件待辦',
      }
    : {
        work: `${name} 的工作`,
        pinned: `${name} 標記的`,
        todos: `${name} 的個人待辦`,
        workEmpty: `目前沒有排給 ${name} 的事`,
        pinnedEmpty: `${name} 還沒有標記的任務`,
        todosEmpty: `${name} 還沒有個人待辦`,
      };
}

/** 排序播報文案 */
export const announce = {
  pickup: (title: string, n: number, m: number) => `已拿起 ${title}，位置 ${n} / ${m}`,
  move: (n: number) => `已移到位置 ${n}`,
  drop: (n: number) => `已放到位置 ${n}`,
  cancel: () => '已取消',
};

/* ── 自由待辦的小狀態 ─────────────────────── */

/** 狀態 chip 的色調（只用 Badge 的語意色）：延後 = 黃、進行中 = 藍、完成 = 綠、其餘灰 */
export const STATUS_TONE: Record<PersonalStatus, 'neutral' | 'accent' | 'success' | 'warning'> = {
  todo: 'neutral',
  doing: 'accent',
  deferred: 'warning',
  cancelled: 'neutral',
  done: 'success',
};

export type StatusFilter = 'all' | 'doing' | 'deferred' | 'cancelled' | 'done';
export const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'doing', label: '進行中' },
  { value: 'deferred', label: '延後' },
  { value: 'cancelled', label: '取消' },
  { value: 'done', label: '已完成' },
];

/** 延後 / 取消：沉到清單後面的「暫緩」群組 */
export const isParked = (i: PersonalItem) => i.status === 'deferred' || i.status === 'cancelled';

/**
 * 「全部」檢視的分組（保持 sortOrder 順序）：
 * active = 待處理 + 進行中（可拖曳排序）、parked = 延後 + 取消（沉到後面）、done = 完成（預設收合）
 */
export function groupTodos(items: readonly PersonalItem[]) {
  return {
    active: items.filter((i) => i.status === 'todo' || i.status === 'doing'),
    parked: items.filter(isParked),
    done: items.filter((i) => i.status === 'done'),
  };
}

/** 單一狀態篩選（all 回傳全部） */
export function filterTodos(items: readonly PersonalItem[], filter: StatusFilter): PersonalItem[] {
  return filter === 'all' ? [...items] : items.filter((i) => i.status === filter);
}

/** 各篩選鈕上的數量 */
export function filterCounts(items: readonly PersonalItem[]): Record<StatusFilter, number> {
  const count = (st: PersonalStatus) => items.filter((i) => i.status === st).length;
  return {
    all: items.length,
    doing: count('doing'),
    deferred: count('deferred'),
    cancelled: count('cancelled'),
    done: count('done'),
  };
}

/** `?todo=<id>`：目前開啟 inspector 的待辦 id */
export function readTodoParam(sp: URLSearchParams): number | null {
  const raw = sp.get('todo');
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return n > 0 ? n : null;
}
