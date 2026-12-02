import { describe, expect, it } from 'vitest';
import type { InboxItem } from '../../../shared/notifications.ts';
import type { PersonalItem, PersonalStatus } from '../../../shared/personal.ts';
import type { Status } from '../../../shared/projects.ts';
import type { Task } from '../../../shared/tasks.ts';
import { todayString } from '../../lib/format.ts';
import {
  agendaCounts,
  agendaDateText,
  bucketOf,
  BUCKET_LIMIT,
  buildAgenda,
  completionStatus,
  doneTasks,
  hasRepliedSince,
  mentionCandidates,
  reopenStatus,
  summaryText,
  taskAgendaDate,
  todayHeading,
  visibleEntries,
  weekEndOf,
  type AgendaGroup,
} from './model.ts';

/*
 * 「我的工作」的分組邏輯（model.ts；docs/design/ui-b-p2.md §2）。
 * 基準日 2026-12-02 是週三；那一週是 11/30（一）～ 12/06（日）。
 */

const WED = '2026-12-02';

const st = (id: number, category: Status['category'], sortOrder = id): Status => ({
  id,
  name: `S${id}`,
  color: 'gray',
  category,
  sortOrder,
  createdAt: 0,
  updatedAt: 0,
});
const statuses = new Map<number, Status>([
  [1, st(1, 'todo')],
  [2, st(2, 'doing')],
  [4, st(4, 'done')],
]);

const task = (id: number, over: Partial<Task> & { isBlocked?: boolean } = {}): Task => ({
  id,
  projectId: 1,
  title: `T${id}`,
  description: '',
  statusId: 1,
  assigneeId: 1,
  priority: 'none',
  startDate: null,
  dueDate: null,
  estimateHours: null,
  progress: 0,
  sortOrder: id,
  custom: {},
  createdBy: null,
  updatedBy: null,
  deletedAt: null,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

const todo = (
  id: number,
  status: PersonalStatus = 'todo',
  over: Partial<PersonalItem> = {},
): PersonalItem => ({
  id,
  userId: 1,
  title: `待辦${id}`,
  note: '',
  detail: '',
  status,
  dueDate: null,
  isDone: status === 'done',
  taskId: null,
  sortOrder: id,
  createdAt: 0,
  updatedAt: 0,
  ...over,
});

const keys = (groups: AgendaGroup[]) =>
  Object.fromEntries(groups.map((g) => [g.bucket, g.entries.map((e) => e.key)]));

/** 不經過本地時區的對照算法：用 UTC 算出該日期所在週的週日 */
function sundayByUtc(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number) as [number, number, number];
  const t = Date.UTC(y, m - 1, d);
  const dow = new Date(t).getUTCDay();
  return new Date(t + ((7 - dow) % 7) * 86_400_000).toISOString().slice(0, 10);
}

describe('weekEndOf（本週 = 週一到週日）', () => {
  it('週間：回傳同一週的週日', () => {
    expect(weekEndOf(WED)).toBe('2026-12-06');
    expect(weekEndOf('2026-11-30')).toBe('2026-12-06'); // 週一
    expect(weekEndOf('2026-12-05')).toBe('2026-12-06'); // 週六
  });
  it('週日／週一邊界：週日是本週最後一天，週一開始新的一週', () => {
    expect(weekEndOf('2026-12-06')).toBe('2026-12-06');
    expect(weekEndOf('2026-12-07')).toBe('2026-12-13');
  });
  it('跨月、跨年', () => {
    expect(weekEndOf('2026-10-29')).toBe('2026-11-01');
    expect(weekEndOf('2026-12-30')).toBe('2027-01-03');
    expect(weekEndOf('2027-01-01')).toBe('2027-01-03');
  });
  it('時區：連續兩年每一天都和 UTC 對照算法一致（不會因為本地時區或日光節約差一天）', () => {
    let day = '2026-01-01';
    for (let i = 0; i < 800; i++) {
      const end = weekEndOf(day);
      expect(end, day).toBe(sundayByUtc(day));
      expect(end >= day, day).toBe(true);
      const [y, m, d] = day.split('-').map(Number) as [number, number, number];
      day = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
    }
  });
  it('格式不合法時原樣回傳', () => {
    expect(weekEndOf('not-a-date')).toBe('not-a-date');
  });
});

describe('bucketOf', () => {
  it('逾期 / 今天 / 本週 / 之後 / 沒有日期', () => {
    expect(bucketOf('2026-12-01', WED)).toBe('overdue');
    expect(bucketOf('2025-12-31', WED)).toBe('overdue');
    expect(bucketOf(WED, WED)).toBe('today');
    expect(bucketOf('2026-12-03', WED)).toBe('week');
    expect(bucketOf('2026-12-06', WED)).toBe('week'); // 本週日還算本週
    expect(bucketOf('2026-12-07', WED)).toBe('later'); // 下週一
    expect(bucketOf('2027-01-05', WED)).toBe('later');
    expect(bucketOf(null, WED)).toBe('none');
  });
  it('本週稍早的日子是逾期，不是本週', () => {
    expect(bucketOf('2026-11-30', WED)).toBe('overdue');
  });
  it('週日：本週只剩今天，週一的事算之後；週六的事已逾期', () => {
    const sun = '2026-12-06';
    expect(bucketOf(sun, sun)).toBe('today');
    expect(bucketOf('2026-12-07', sun)).toBe('later');
    expect(bucketOf('2026-12-05', sun)).toBe('overdue');
  });
  it('週一：到週日都算本週，下週一算之後，昨天（上週日）算逾期', () => {
    const mon = '2026-12-07';
    expect(bucketOf('2026-12-08', mon)).toBe('week');
    expect(bucketOf('2026-12-13', mon)).toBe('week');
    expect(bucketOf('2026-12-14', mon)).toBe('later');
    expect(bucketOf('2026-12-06', mon)).toBe('overdue');
  });
  it('跨週、跨年：12/30（三）當週到 1/3（日），1/4 算之後', () => {
    expect(bucketOf('2027-01-03', '2026-12-30')).toBe('week');
    expect(bucketOf('2027-01-04', '2026-12-30')).toBe('later');
  });
  it('時區：「今天」取本地日期，午夜前後各算各的一天', () => {
    // 以本地時間建構，在任何時區跑結果都一樣
    const beforeMidnight = todayString(new Date(2026, 11, 6, 23, 59, 59).getTime());
    const afterMidnight = todayString(new Date(2026, 11, 7, 0, 0, 1).getTime());
    expect(beforeMidnight).toBe('2026-12-06');
    expect(afterMidnight).toBe('2026-12-07');
    expect(bucketOf('2026-12-07', beforeMidnight)).toBe('later'); // 週日晚上：明天（週一）是之後
    expect(bucketOf('2026-12-07', afterMidnight)).toBe('today'); // 過了午夜：變成今天
    expect(bucketOf('2026-12-06', afterMidnight)).toBe('overdue');
  });
});

describe('taskAgendaDate（任務用哪一天分組）', () => {
  it('有到期日：看到期日，開始日不影響', () => {
    expect(taskAgendaDate({ startDate: null, dueDate: '2026-12-05' }, WED)).toEqual({
      date: '2026-12-05',
      kind: 'due',
    });
    expect(taskAgendaDate({ startDate: '2026-11-20', dueDate: '2026-12-20' }, WED)).toEqual({
      date: '2026-12-20',
      kind: 'due',
    });
  });
  it('只有開始日、還沒開始：看開始日', () => {
    expect(taskAgendaDate({ startDate: '2026-12-04', dueDate: null }, WED)).toEqual({
      date: '2026-12-04',
      kind: 'start',
    });
  });
  it('只有開始日、今天開始或已經開始：算今天（不會變成逾期）', () => {
    expect(taskAgendaDate({ startDate: WED, dueDate: null }, WED)).toEqual({ date: WED, kind: 'start' });
    expect(taskAgendaDate({ startDate: '2026-11-01', dueDate: null }, WED)).toEqual({
      date: WED,
      kind: 'start',
    });
  });
  it('沒有任何日期：null', () => {
    expect(taskAgendaDate({ startDate: null, dueDate: null }, WED)).toBeNull();
  });
});

describe('buildAgenda', () => {
  it('任務與個人待辦混排，依時間分成五組', () => {
    const groups = buildAgenda(
      [
        task(1, { dueDate: '2026-12-01' }),
        task(2, { dueDate: WED }),
        task(3, { dueDate: '2026-12-04' }),
        task(4, { dueDate: '2026-12-08' }),
        task(5),
      ],
      [
        todo(11, 'todo', { dueDate: WED }),
        todo(12, 'doing', { dueDate: '2026-12-03' }),
        todo(13, 'todo'),
        todo(14, 'todo', { dueDate: '2026-11-25' }),
      ],
      statuses,
      WED,
    );
    expect(groups.map((g) => g.bucket)).toEqual(['overdue', 'today', 'week', 'later', 'none']);
    expect(groups.map((g) => g.label)).toEqual(['逾期', '今天', '本週', '之後', '沒有日期']);
    expect(keys(groups)).toEqual({
      overdue: ['todo-14', 'task-1'],
      today: ['task-2', 'todo-11'],
      week: ['todo-12', 'task-3'],
      later: ['task-4'],
      none: ['task-5', 'todo-13'],
    });
  });
  it('已完成的任務不列；延後、取消、完成的個人待辦不列', () => {
    const groups = buildAgenda(
      [task(1, { dueDate: WED, statusId: 4 }), task(2, { dueDate: WED })],
      [
        todo(11, 'deferred', { dueDate: WED }),
        todo(12, 'cancelled', { dueDate: WED }),
        todo(13, 'done', { dueDate: WED }),
        todo(14, 'doing', { dueDate: WED }),
      ],
      statuses,
      WED,
    );
    expect(keys(groups).today).toEqual(['task-2', 'todo-14']);
    expect(groups.reduce((n, g) => n + g.entries.length, 0)).toBe(2);
  });
  it('只有開始日的任務：未開始排在開始那天，已開始排在今天', () => {
    const groups = buildAgenda(
      [
        task(1, { startDate: '2026-11-20' }),
        task(2, { startDate: '2026-12-05' }),
        task(3, { startDate: '2026-12-15' }),
        task(4, { startDate: '2026-12-01', dueDate: '2026-12-20' }),
      ],
      [],
      statuses,
      WED,
    );
    expect(keys(groups)).toEqual({
      overdue: [],
      today: ['task-1'],
      week: ['task-2'],
      later: ['task-3', 'task-4'],
      none: [],
    });
    expect(groups[1]!.entries[0]!.when).toEqual({ date: WED, kind: 'start' });
  });
  it('同組內依日期近→遠；同一天任務在前、待辦依自己排的順序', () => {
    const groups = buildAgenda(
      [
        task(9, { dueDate: '2026-12-10' }),
        task(3, { dueDate: '2026-12-10' }),
        task(5, { dueDate: '2026-12-08' }),
      ],
      [
        todo(21, 'todo', { dueDate: '2026-12-10', sortOrder: 5 }),
        todo(22, 'todo', { dueDate: '2026-12-10', sortOrder: 1 }),
      ],
      statuses,
      WED,
    );
    expect(keys(groups).later).toEqual(['task-5', 'task-3', 'task-9', 'todo-22', 'todo-21']);
  });
  it('沒有日期：任務依 id、待辦依自己排的順序', () => {
    const groups = buildAgenda(
      [task(8), task(2)],
      [todo(31, 'todo', { sortOrder: 2 }), todo(32, 'todo', { sortOrder: 1 })],
      statuses,
      WED,
    );
    expect(keys(groups).none).toEqual(['task-2', 'task-8', 'todo-32', 'todo-31']);
  });
  it('跨週：同一批資料，換一天看分組就跟著變', () => {
    const tasks = [task(1, { dueDate: '2026-12-06' }), task(2, { dueDate: '2026-12-07' })];
    expect(keys(buildAgenda(tasks, [], statuses, '2026-12-05'))).toMatchObject({
      week: ['task-1'],
      later: ['task-2'],
    });
    expect(keys(buildAgenda(tasks, [], statuses, '2026-12-06'))).toMatchObject({
      today: ['task-1'],
      later: ['task-2'],
    });
    expect(keys(buildAgenda(tasks, [], statuses, '2026-12-07'))).toMatchObject({
      overdue: ['task-1'],
      today: ['task-2'],
    });
  });
  it('空資料：五組都是空的', () => {
    const groups = buildAgenda([], [], statuses, WED);
    expect(groups).toHaveLength(5);
    expect(groups.every((g) => g.entries.length === 0)).toBe(true);
  });
});

describe('doneTasks', () => {
  it('只留已完成，最近更新的在前', () => {
    const list = [task(1), task(2, { statusId: 4, updatedAt: 10 }), task(3, { statusId: 4, updatedAt: 20 })];
    expect(doneTasks(list, statuses).map((t) => t.id)).toEqual([3, 2]);
  });
});

describe('visibleEntries', () => {
  it('超過上限時只顯示前幾筆並回報收起來的數量；展開後全部顯示', () => {
    expect(visibleEntries([1, 2, 3, 4, 5], 3, false)).toEqual({ shown: [1, 2, 3], hidden: 2 });
    expect(visibleEntries([1, 2, 3, 4, 5], 3, true)).toEqual({ shown: [1, 2, 3, 4, 5], hidden: 0 });
    expect(visibleEntries([1, 2, 3], 3, false)).toEqual({ shown: [1, 2, 3], hidden: 0 });
  });
  it('逾期與今天不設上限；之後與沒有日期只先顯示 3 筆', () => {
    expect(BUCKET_LIMIT.overdue).toBe(Infinity);
    expect(BUCKET_LIMIT.today).toBe(Infinity);
    expect(BUCKET_LIMIT.later).toBe(3);
    expect(BUCKET_LIMIT.none).toBe(3);
  });
});

describe('agendaCounts / summaryText', () => {
  const groups = buildAgenda(
    [
      task(1, { dueDate: '2026-12-01' }),
      task(2, { dueDate: WED }),
      task(3, { dueDate: WED, isBlocked: true }), // 今天的等待中：已經算在「今天」，不重複算進「另有」
      task(4, { dueDate: '2026-12-04', isBlocked: true }),
      task(5, { isBlocked: true }),
      task(6, { dueDate: '2026-12-20' }),
    ],
    [todo(11, 'todo', { dueDate: WED })],
    statuses,
    WED,
  );
  it('數量：今天、逾期、其餘在等前置任務的', () => {
    expect(agendaCounts(groups)).toEqual({ total: 7, today: 3, overdue: 1, waiting: 2 });
  });
  it('完整句', () => {
    expect(summaryText(agendaCounts(groups))).toBe(
      '今天有 3 件要做，1 件已經逾期。另有 2 件在等前置任務完成。',
    );
  });
  it('數字為 0 的子句省略', () => {
    const c = { total: 5, today: 0, overdue: 0, waiting: 0 };
    expect(summaryText({ ...c, today: 2 })).toBe('今天有 2 件要做。');
    expect(summaryText({ ...c, overdue: 3 })).toBe('有 3 件已經逾期。');
    expect(summaryText({ ...c, waiting: 1 })).toBe('有 1 件在等前置任務完成。');
    expect(summaryText({ ...c, today: 2, waiting: 1 })).toBe('今天有 2 件要做。另有 1 件在等前置任務完成。');
    expect(summaryText({ ...c, overdue: 1, waiting: 4 })).toBe(
      '有 1 件已經逾期。另有 4 件在等前置任務完成。',
    );
    expect(summaryText({ ...c, today: 1, overdue: 1 })).toBe('今天有 1 件要做，1 件已經逾期。');
  });
  it('全部為 0：一句平和的話（有事但都不急 / 完全沒事）', () => {
    expect(summaryText({ total: 4, today: 0, overdue: 0, waiting: 0 })).toBe(
      '今天沒有到期的事，照自己的步調來就好。',
    );
    expect(summaryText({ total: 0, today: 0, overdue: 0, waiting: 0 })).toBe('目前沒有排給你的事。');
  });
  it('檢視其他成員：帶名字', () => {
    expect(summaryText({ total: 3, today: 2, overdue: 1, waiting: 0 }, '王小明')).toBe(
      '王小明 今天有 2 件要做，1 件已經逾期。',
    );
    expect(summaryText({ total: 3, today: 0, overdue: 0, waiting: 0 }, '王小明')).toBe(
      '王小明 今天沒有到期的事。',
    );
    expect(summaryText({ total: 0, today: 0, overdue: 0, waiting: 0 }, '王小明')).toBe(
      '目前沒有排給 王小明 的事。',
    );
  });
});

describe('agendaDateText / todayHeading', () => {
  it('今天、明天、昨天', () => {
    expect(agendaDateText(WED, WED)).toBe('今天');
    expect(agendaDateText('2026-12-03', WED)).toBe('明天');
    expect(agendaDateText('2026-12-01', WED)).toBe('昨天');
  });
  it('本週內其餘的日子寫星期；更早或更遠寫日期，跨年帶年份', () => {
    expect(agendaDateText('2026-12-04', WED)).toBe('週五');
    expect(agendaDateText('2026-12-06', WED)).toBe('週日');
    expect(agendaDateText('2026-12-07', WED)).toBe('12/07');
    expect(agendaDateText('2026-11-30', WED)).toBe('11/30');
    expect(agendaDateText('2027-01-05', WED)).toBe('2027/01/05');
  });
  it('頁首的今天', () => {
    expect(todayHeading(WED)).toBe('12/2 週三');
    expect(todayHeading('2027-01-03')).toBe('1/3 週日');
  });
});

describe('completionStatus / reopenStatus', () => {
  it('完成 = 排最前面的完成類狀態；取消完成 = 排最前面的非完成類狀態', () => {
    const list = [st(9, 'done', 9), st(4, 'done', 4), st(2, 'doing', 2), st(1, 'todo', 1)];
    expect(completionStatus(list)?.id).toBe(4);
    expect(reopenStatus(list)?.id).toBe(1);
  });
  it('沒有完成類狀態時不提供', () => {
    expect(completionStatus([st(1, 'todo')])).toBeUndefined();
    expect(reopenStatus([st(4, 'done')])).toBeUndefined();
  });
});

describe('等我回覆', () => {
  const note = (id: number, over: Partial<InboxItem> = {}): InboxItem => ({
    id,
    event: 'mentioned',
    taskId: 100,
    taskTitle: '任務',
    actorId: 2,
    actorName: '林怡君',
    line: '林怡君 在留言中提到你',
    excerpt: '可以先給我一版數字嗎？',
    count: 1,
    createdAt: id * 1000,
    readAt: null,
    ...over,
  });
  it('只留還沒讀的「提到你」；同一個任務留最新一則；新的在前', () => {
    const items = [
      note(1),
      note(2, { event: 'commented' }),
      note(3, { taskId: 200 }),
      note(4, { readAt: 9999 }),
      note(5),
      note(6, { taskId: null }),
    ];
    expect(mentionCandidates(items).map((i) => i.id)).toEqual([5, 3]);
  });
  it('被提到之後自己留過言（主訊息或回覆）就算已回覆', () => {
    const c = (authorId: number | null, createdAt: number, deletedAt: number | null = null) => ({
      authorId,
      createdAt,
      deletedAt,
    });
    expect(hasRepliedSince([], 1, 1000)).toBe(false);
    expect(hasRepliedSince([{ ...c(2, 1000), replies: [c(1, 900)] }], 1, 1000)).toBe(false); // 提到之前的留言不算
    expect(hasRepliedSince([{ ...c(2, 1000), replies: [c(1, 1500)] }], 1, 1000)).toBe(true);
    expect(hasRepliedSince([{ ...c(1, 2000), replies: [] }], 1, 1000)).toBe(true);
    expect(hasRepliedSince([{ ...c(2, 1000), replies: [c(3, 1500)] }], 1, 1000)).toBe(false); // 別人的回覆不算
    expect(hasRepliedSince([{ ...c(2, 1000), replies: [c(1, 1500, 1600)] }], 1, 1000)).toBe(false); // 已刪除不算
  });
});
