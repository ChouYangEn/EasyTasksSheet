import type { Capability } from '../../shared/permissions.ts';
import type { IconName } from '../ui/Icon.tsx';

export type NavChild = {
  key: string;
  label: string;
  to: string;
  /** 這些路徑也算在這個子項底下（例：延遲鏈是甘特圖裡的入口，不是獨立檢視） */
  alsoActive?: string[];
};

export type NavEntry = {
  key: string;
  label: string;
  to: string;
  icon: IconName;
  /** 需要的權限（無此權限時不顯示） */
  capability?: Capability;
  /** 具備其中任一權限即顯示（設定時取代 capability 的判斷） */
  anyOf?: Capability[];
  /** 只在完全相同路徑時標示為目前頁（子路徑另有自己的導覽項目時用） */
  end?: boolean;
  /** 項目右側的數字：inbox = 站內通知未讀數 */
  badge?: 'inbox';
  children?: NavChild[];
};

export type NavSectionKey = 'mine' | 'team' | 'tools' | 'admin';

export type NavSection = {
  key: NavSectionKey;
  label: string;
  /** 可收合的區段（管理）：預設收起，進入該區的頁面時自動展開 */
  collapsible?: boolean;
  /** 側欄收成只剩圖示時，可收合區段用這個圖示代表整組 */
  icon?: IconName;
  entries: NavEntry[];
};

/**
 * 側邊導覽（docs/design/ui-b-p5.md）：我的 / 團隊 / 工具 / 管理 四個區段。
 * 管理區的項目依 capability 顯示（docs/permissions.md），一項都沒有時整個區段不出現。
 */
export const NAV_SECTIONS: NavSection[] = [
  {
    key: 'mine',
    label: '我的',
    entries: [
      { key: 'me', label: '我的工作', to: '/me', icon: 'user' },
      // 站內通知（docs/design/notifications.md §15）：與頂欄鈴鐺同一份資料，這裡是整頁版
      { key: 'inbox', label: '通知', to: '/inbox', icon: 'bell', badge: 'inbox' },
    ],
  },
  {
    key: 'team',
    label: '團隊',
    entries: [
      {
        key: 'tasks',
        label: '任務',
        to: '/tasks',
        icon: 'listCheck',
        children: [
          { key: 'list', label: '清單', to: '/tasks/list' },
          { key: 'kanban', label: '看板', to: '/tasks/kanban' },
          { key: 'calendar', label: '月曆', to: '/tasks/calendar' },
          { key: 'gantt', label: '甘特圖', to: '/tasks/gantt', alsoActive: ['/tasks/delay-link'] },
        ],
      },
      // 團隊近況 = 原「總覽」＋原「團隊排程」兩個頁籤（features/team）
      { key: 'team', label: '團隊近況', to: '/team', icon: 'dashboard' },
      // 回報箱（docs/design/report-box.md）：路由沿用 /feedback，舊連結不失效
      { key: 'feedback', label: '回報箱', to: '/feedback', icon: 'chat' },
    ],
  },
  {
    key: 'tools',
    label: '工具',
    entries: [
      { key: 'eng', label: '工程追蹤', to: '/eng', icon: 'branch' },
      // 自動化規則（docs/design/automations.md）：全員可看；全域規則的新增需 automations.manage（預設全員，只能改自己建立的），管理全部需 automations.manage_all
      { key: 'automations', label: '自動化', to: '/automations', icon: 'zap' },
    ],
  },
  {
    key: 'admin',
    label: '管理',
    collapsible: true,
    icon: 'tool',
    entries: [
      { key: 'admin', label: '成員管理', to: '/admin/users', icon: 'usersCog', capability: 'members.manage' },
      {
        key: 'admin-data',
        label: '資料管理',
        to: '/admin/data',
        icon: 'inbox',
        capability: 'data.export_json',
        end: true,
      },
      {
        key: 'admin-sync',
        label: '資料同步',
        to: '/admin/data/sync',
        icon: 'refresh',
        capability: 'sync.resolve',
        anyOf: ['sync.manage', 'sync.resolve'],
      },
      { key: 'admin-audit', label: '稽核紀錄', to: '/admin/audit', icon: 'clock', capability: 'audit.view' },
      {
        key: 'admin-permissions',
        label: '權限設定',
        to: '/admin/permissions',
        icon: 'key',
        capability: 'permissions.configure',
      },
      // 通知與串聯（docs/design/notifications.md）：寄信設定、聊天頻道、發送紀錄；預設只有超級管理員
      {
        key: 'admin-integrations',
        label: '通知與串聯',
        to: '/admin/integrations',
        icon: 'bell',
        capability: 'integrations.manage',
      },
    ],
  },
];

/** 全部導覽項目（不分區段；命令面板等需要平面清單時用） */
export const NAV_ENTRIES: NavEntry[] = NAV_SECTIONS.flatMap((s) => s.entries);

/** 這個項目對目前登入者是否可見 */
export function isEntryVisible(entry: NavEntry, caps: ReadonlySet<string>): boolean {
  if (!entry.capability && !entry.anyOf) return true;
  return (entry.anyOf ?? [entry.capability!]).some((c) => caps.has(c));
}

/** 依權限過濾後的區段；沒有任何可見項目的區段不回傳 */
export function visibleSections(caps: ReadonlySet<string>): NavSection[] {
  return NAV_SECTIONS.map((s) => ({
    ...s,
    entries: s.entries.filter((e) => isEntryVisible(e, caps)),
  })).filter((s) => s.entries.length > 0);
}

const trimSlash = (pathname: string) => (pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname);

/** 子項是否為目前所在的檢視（含 alsoActive 的路徑） */
export function isChildActive(child: NavChild, pathname: string): boolean {
  const p = trimSlash(pathname);
  return p === child.to || (child.alsoActive ?? []).includes(p);
}

/** 目前路徑是否在這個區段的某個項目底下（可收合區段據此自動展開） */
export function isInSection(section: NavSection, pathname: string): boolean {
  const p = trimSlash(pathname);
  return section.entries.some((e) => p === e.to || p.startsWith(`${e.to}/`));
}

/** 任務區頂層的檢視頁籤（順序與側欄一致）。延遲鏈不在其中：它是甘特圖頁上的入口，網址仍可直接進入 */
export const TASK_VIEWS = ['list', 'kanban', 'calendar', 'gantt'] as const;
export type TaskView = (typeof TASK_VIEWS)[number];

/** 延遲鏈：掛在甘特圖底下的頁面，不是頂層檢視 */
export const DELAY_LINK_PATH = '/tasks/delay-link';

export const LAST_TASK_VIEW_KEY = 'ts.lastTaskView';
export const SIDEBAR_PREF_KEY = 'ts.sidebar';
/** 側欄「管理」區段的展開狀態（open / closed；未設定 = 收起） */
export const ADMIN_NAV_KEY = 'ts.nav.admin';
