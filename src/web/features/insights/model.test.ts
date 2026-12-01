import { describe, expect, it } from 'vitest';
import type { AttentionGroup } from '../../../shared/insights.ts';
import {
  defaultAttentionKey,
  focusLink,
  hoursText,
  loadLevel,
  memberGanttLink,
  memberListLink,
  memberUnscheduledLink,
  reasonText,
  remainingHours,
  sortWorkloadMembers,
  taskRangeText,
  weekCaption,
  weekLabel,
} from './model.ts';

const member = (id: number, displayName: string, count: number) => ({
  user: { id, username: `u${id}`, displayName },
  weeks: [{ count, hours: 0, hoursKnown: 0, busy: count >= 6, taskIds: [] }],
});

describe('成員排序', () => {
  it('依姓名排序，不受負載影響', () => {
    const list = [member(1, '王小明', 9), member(2, '李大華', 0), member(3, '王小明', 1)];
    const sorted = sortWorkloadMembers(list);
    expect(sorted.map((m) => m.user.id)).toEqual(
      [...list]
        .sort(
          (a, b) =>
            new Intl.Collator('zh-Hant').compare(a.user.displayName, b.user.displayName) ||
            a.user.id - b.user.id,
        )
        .map((m) => m.user.id),
    );
    // 把負載對調，順序不變
    const swapped = list.map((m, i) => ({ ...m, weeks: [{ ...m.weeks[0]!, count: [0, 9, 3][i]! }] }));
    expect(sortWorkloadMembers(swapped).map((m) => m.user.id)).toEqual(sorted.map((m) => m.user.id));
  });
});

describe('底色級距與工時', () => {
  it('固定門檻三級', () => {
    expect([0, 1, 2, 3, 5, 6, 12].map(loadLevel)).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });
  it('剩餘工時與顯示', () => {
    expect(remainingHours({ estimateHours: 8, progress: 50 })).toBe(4);
    expect(remainingHours({ estimateHours: null, progress: 0 })).toBeNull();
    expect(hoursText(17.6)).toBe('約 18h');
  });
});

describe('連結路徑', () => {
  it('一律是以 /tasks/ 開頭的路由路徑（不含 BASE_PATH）', () => {
    const links = [
      focusLink('conflict'),
      memberListLink(3),
      memberListLink('none'),
      memberGanttLink(3),
      memberGanttLink('none'),
      memberUnscheduledLink(3),
    ];
    for (const l of links) {
      expect(l.startsWith('/tasks/')).toBe(true);
      expect(l).not.toContain('easytasks');
    }
    expect(focusLink('due-soon')).toBe('/tasks/list?focus=due-soon');
    expect(memberGanttLink(3)).toBe('/tasks/gantt?assignee=3&group=assignee');
    expect(memberListLink('none')).toBe('/tasks/list?assignee=none');
  });
});

describe('需要留意', () => {
  const g = (key: AttentionGroup['key'], count: number): AttentionGroup => ({ key, count, items: [] });
  it('預設選第一個有數量的類別', () => {
    expect(defaultAttentionKey([g('conflict', 0), g('blocking', 0), g('overdue', 2)])).toBe('overdue');
    expect(defaultAttentionKey([g('conflict', 0)])).toBeNull();
  });

  it('原因文字', () => {
    const ctx = { titleOf: (id: number) => (id === 31 ? '設計登入頁' : undefined), today: '2026-12-01' };
    expect(
      reasonText('conflict', { taskId: 1, delayDays: 3, blockerId: 31, blockerEnd: '2026-12-10' }, ctx),
    ).toEqual({ text: '預計延後 3 天', detail: '等待「設計登入頁」（預計 12/10 完成）', tone: 'warning' });
    expect(reasonText('conflict', { taskId: 1, delayDays: null }, ctx).text).toBe('時程衝突');
    expect(reasonText('blocking', { taskId: 1, downstream: 4 }, ctx).text).toBe(
      '完成後，有 4 個任務可以往下進行',
    );
    expect(reasonText('overdue', { taskId: 1, overdueDays: 5 }, ctx)).toEqual({
      text: '逾期 5 天',
      tone: 'overdue',
    });
    expect(reasonText('due-soon', { taskId: 1, dueInDays: 0 }, ctx).text).toBe('今天到期');
    expect(reasonText('due-soon', { taskId: 1, dueInDays: 2 }, ctx).text).toBe('2 天後到期');
    expect(reasonText('stale', { taskId: 1, idleDays: 9 }, ctx).text).toBe('9 天沒有更新');
    expect(reasonText('unscheduled', { taskId: 1 }, ctx).text).toBe('還沒有開始日與到期日');
  });
});

describe('週與日期', () => {
  it('欄標題與明細標題', () => {
    expect(weekLabel({ start: '2026-11-30', end: '2026-12-06', current: true })).toBe('本週');
    expect(weekLabel({ start: '2026-12-07', end: '2026-12-13', current: false })).toBe('12/7–12/13');
    expect(weekCaption({ start: '2026-11-30', end: '2026-12-06', current: true })).toBe('本週（11/30–12/6）');
  });
  it('任務日期區間', () => {
    expect(taskRangeText('2026-11-24', '2026-12-02', '2026-12-01')).toBe('11/24–12/02');
    expect(taskRangeText(null, '2026-12-02', '2026-12-01')).toBe('12/02');
    expect(taskRangeText('2026-12-02', null, '2026-12-01')).toBe('12/02');
  });
});
