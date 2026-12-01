import { describe, expect, it } from 'vitest';
import { taskListQuery } from '../../shared/tasks.ts';
import {
  clearTaskFilters,
  emptyFilters,
  hasActiveFilters,
  newTaskMatchesFocus,
  parseTaskFilters,
  toggleValue,
  toTaskQueryString,
  writeTaskFilters,
} from './filters.ts';

const sp = (s: string) => new URLSearchParams(s);

describe('parseTaskFilters', () => {
  it('空網址得到空條件', () => {
    expect(parseTaskFilters(sp(''))).toEqual(emptyFilters());
  });

  it('解析逗號分隔多值，排序並去重', () => {
    expect(parseTaskFilters(sp('q=%20報告%20&project=3,1,3&status=4,2&assignee=5,none,2'))).toEqual({
      q: '報告',
      project: [1, 3],
      status: [2, 4],
      assignee: ['none', 2, 5],
      focus: null,
    });
  });

  it('忽略格式錯誤的值', () => {
    expect(parseTaskFilters(sp('project=abc,2,,-1,0&assignee=x,none&status='))).toEqual({
      q: '',
      project: [2],
      assignee: ['none'],
      status: [],
      focus: null,
    });
  });
});

describe('writeTaskFilters', () => {
  it('寫入時保留其他參數（如 task）並刪除空值', () => {
    const next = writeTaskFilters(sp('task=7&project=1&q=abc'), { project: [], status: [3, 1] });
    expect(next.get('task')).toBe('7');
    expect(next.has('project')).toBe(false);
    expect(next.get('status')).toBe('1,3');
    expect(next.get('q')).toBe('abc');
  });

  it('assignee none 以字串 none 寫入', () => {
    expect(writeTaskFilters(sp(''), { assignee: [4, 'none'] }).get('assignee')).toBe('none,4');
  });

  it('來回轉換一致', () => {
    const f = { q: 'x', project: [2], assignee: ['none' as const, 1], status: [3], focus: 'stale' as const };
    expect(parseTaskFilters(writeTaskFilters(sp(''), f))).toEqual(f);
  });

  it('clearTaskFilters 只清篩選參數（含 focus）', () => {
    const next = clearTaskFilters(sp('q=a&project=1&assignee=none&status=2&focus=overdue&task=9'));
    expect(next.toString()).toBe('task=9');
  });
});

describe('focus（只看）', () => {
  it('解析合法值，不合法視為 null', () => {
    expect(parseTaskFilters(sp('focus=due-soon')).focus).toBe('due-soon');
    expect(parseTaskFilters(sp('focus=late')).focus).toBeNull();
    expect(parseTaskFilters(sp('focus=')).focus).toBeNull();
  });

  it('寫回與移除', () => {
    expect(writeTaskFilters(sp('task=1'), { focus: 'conflict' }).toString()).toBe('task=1&focus=conflict');
    expect(writeTaskFilters(sp('focus=conflict&q=a'), { focus: null }).toString()).toBe('q=a');
    // 其他條件改變時保留 focus
    expect(writeTaskFilters(sp('focus=stale'), { status: [2] }).get('focus')).toBe('stale');
  });

  it('算作有效篩選，並帶進 API 查詢', () => {
    const f = { ...emptyFilters(), focus: 'overdue' as const };
    expect(hasActiveFilters(f)).toBe(true);
    expect(toTaskQueryString(f)).toBe('?focus=overdue');
    expect(taskListQuery.parse({ focus: 'overdue' })).toEqual({ focus: 'overdue' });
    expect(taskListQuery.safeParse({ focus: 'late' }).success).toBe(false);
  });

  it('剛建立的任務只依日期判斷', () => {
    const today = '2026-12-01';
    const t = (startDate: string | null, dueDate: string | null) => ({ startDate, dueDate });
    expect(newTaskMatchesFocus(t(null, null), null, today)).toBe(true);
    expect(newTaskMatchesFocus(t(null, null), 'unscheduled', today)).toBe(true);
    expect(newTaskMatchesFocus(t(null, '2026-11-30'), 'overdue', today)).toBe(true);
    expect(newTaskMatchesFocus(t(null, today), 'overdue', today)).toBe(false);
    expect(newTaskMatchesFocus(t(null, '2026-12-07'), 'due-soon', today)).toBe(true);
    expect(newTaskMatchesFocus(t(null, '2026-12-08'), 'due-soon', today)).toBe(false);
    expect(newTaskMatchesFocus(t(today, null), 'conflict', today)).toBe(false);
  });
});

describe('toTaskQueryString / hasActiveFilters', () => {
  it('無條件為空字串', () => {
    expect(toTaskQueryString(emptyFilters())).toBe('');
    expect(hasActiveFilters(emptyFilters())).toBe(false);
  });

  it('產生的 query 可被後端 taskListQuery 解析', () => {
    const f = parseTaskFilters(sp('q=報告&project=1,2&assignee=none,3&status=4'));
    expect(hasActiveFilters(f)).toBe(true);
    const qs = toTaskQueryString(f);
    const parsed = taskListQuery.parse(Object.fromEntries(new URLSearchParams(qs.slice(1))));
    expect(parsed).toEqual({
      q: '報告',
      project: [1, 2],
      assignee: { ids: [3], none: true },
      status: [4],
    });
  });

  it('toggleValue 切換多選值', () => {
    expect(toggleValue([1, 2], 2)).toEqual([1]);
    expect(toggleValue<number | 'none'>([1], 'none')).toEqual([1, 'none']);
  });
});
