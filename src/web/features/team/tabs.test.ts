import { describe, expect, it } from 'vitest';
import { LEGACY_REDIRECTS, TEAM_TABS, visibleTeamTabs } from './tabs.ts';

describe('團隊近況頁籤', () => {
  it('兩個頁籤：總覽在 /team、團隊排程在 /team/schedule', () => {
    expect(TEAM_TABS.map((t) => [t.label, t.to])).toEqual([
      ['總覽', '/team'],
      ['團隊排程', '/team/schedule'],
    ]);
  });

  it('沒有「團隊排程」權限時只剩總覽', () => {
    expect(visibleTeamTabs(new Set()).map((t) => t.key)).toEqual(['overview']);
    expect(visibleTeamTabs(new Set(['insights.view'])).map((t) => t.key)).toEqual(['overview', 'schedule']);
  });

  it('舊網址對應到頁籤', () => {
    expect(LEGACY_REDIRECTS['/insights']).toBe('/team/schedule');
    expect(LEGACY_REDIRECTS['/overview']).toBe('/team');
  });
});
