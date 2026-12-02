import type { Capability } from '../../../shared/permissions.ts';

/*
 * 團隊近況（/team）的頁籤：原「總覽」與原「團隊排程」原封不動搬進來（docs/design/ui-b-p5.md §2）。
 * 頁籤是子路徑，網址可以直接分享。
 */
export type TeamTab = {
  key: 'overview' | 'schedule';
  label: string;
  to: string;
  /** 只在完全相同路徑時標示為目前頁籤（/team 本身是「總覽」） */
  end?: boolean;
  /** 需要的權限（沒有就不顯示這個頁籤；直接開網址會看到「沒有權限」） */
  capability?: Capability;
};

export const TEAM_PATH = '/team';
export const TEAM_SCHEDULE_PATH = '/team/schedule';

export const TEAM_TABS: TeamTab[] = [
  { key: 'overview', label: '總覽', to: TEAM_PATH, end: true },
  { key: 'schedule', label: '團隊排程', to: TEAM_SCHEDULE_PATH, capability: 'insights.view' },
];

export function visibleTeamTabs(caps: ReadonlySet<string>): TeamTab[] {
  return TEAM_TABS.filter((t) => !t.capability || caps.has(t.capability));
}

/**
 * 舊網址 → 新位置（保留 query 與 hash；例如 /insights?task=12 仍會打開那筆任務）。
 * 「/」不在這裡：它現在是首頁轉址（我的工作，或管理者自選的團隊近況）。
 */
export const LEGACY_REDIRECTS: Record<string, string> = {
  '/insights': TEAM_SCHEDULE_PATH,
  '/overview': TEAM_PATH,
};
