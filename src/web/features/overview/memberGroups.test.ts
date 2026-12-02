import { describe, expect, it } from 'vitest';
import { groupMembers, isNewMember, NEW_MEMBER_DAYS } from './memberGroups.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 2, 4, 0, 0);

const mk = (id: number, idle: boolean, daysAgo: number | null) => ({
  id,
  idle,
  user: { createdAt: daysAgo == null ? null : NOW - daysAgo * DAY },
});
const ids = (xs: { id: number }[]) => xs.map((x) => x.id);

describe('isNewMember', () => {
  it('加入未滿 7 天才算', () => {
    expect(NEW_MEMBER_DAYS).toBe(7);
    expect(isNewMember(NOW, NOW)).toBe(true);
    expect(isNewMember(NOW - 6.9 * DAY, NOW)).toBe(true);
    expect(isNewMember(NOW - 7 * DAY, NOW)).toBe(false);
    expect(isNewMember(NOW - 30 * DAY, NOW)).toBe(false);
  });

  it('沒有建立時間就不當作新成員', () => {
    expect(isNewMember(null, NOW)).toBe(false);
    expect(isNewMember(undefined, NOW)).toBe(false);
  });
});

describe('groupMembers', () => {
  it('進行中 / 可以接新任務 / 剛加入', () => {
    const g = groupMembers(
      [
        mk(1, false, 100),
        mk(2, true, 100),
        mk(3, true, 2),
        mk(4, false, 1),
        mk(5, true, null),
        mk(6, true, 7),
      ],
      NOW,
    );
    expect(ids(g.busy)).toEqual([1, 4]);
    expect(ids(g.available)).toEqual([2, 5, 6]);
    expect(ids(g.newcomers)).toEqual([3]);
  });

  it('剛加入但已經有進行中任務的人照樣列在進行中', () => {
    const g = groupMembers([mk(1, false, 0)], NOW);
    expect(ids(g.busy)).toEqual([1]);
    expect(g.available).toEqual([]);
    expect(g.newcomers).toEqual([]);
  });

  it('各組維持傳入的順序', () => {
    const g = groupMembers([mk(3, true, 50), mk(1, true, 50), mk(2, true, 50)], NOW);
    expect(ids(g.available)).toEqual([3, 1, 2]);
  });
});
