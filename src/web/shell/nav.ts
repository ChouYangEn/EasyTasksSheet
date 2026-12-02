import type { Capability } from '../../shared/permissions.ts';
import type { IconName } from '../ui/Icon.tsx';

export type NavEntry = {
  key: string;
  label: string;
  to: string;
  icon: IconName;
  /** 需要的權限（有設定者歸在分隔線下方的「管理」區，無此權限時不顯示） */
  capability?: Capability;
  /** 具備其中任一權限即顯示（設定時取代 capability 的判斷） */
  anyOf?: Capability[];
  /** 只在完全相同路徑時標示為目前頁（子路徑另有自己的導覽項目時用） */
  end?: boolean;
  children?: { key: string; label: string; to: string }[];
};

/** 側邊導覽：所有頁面入口（成員管理、資料管理依 capability 顯示，見 docs/permissions.md） */
export const NAV_ENTRIES: NavEntry[] = [
  { key: 'overview', label: '總覽', to: '/', icon: 'dashboard' },
  {
    key: 'tasks',
    label: '任務',
    to: '/tasks',
    icon: 'listCheck',
    children: [
      { key: 'list', label: '清單', to: '/tasks/list' },
      { key: 'kanban', label: '看板', to: '/tasks/kanban' },
      { key: 'gantt', label: '甘特圖', to: '/tasks/gantt' },
      { key: 'calendar', label: '月曆', to: '/tasks/calendar' },
      { key: 'delay-link', label: '延遲鏈', to: '/tasks/delay-link' },
    ],
  },
  // 回報箱（docs/design/report-box.md）：路由沿用 /feedback，舊連結不失效
  { key: 'feedback', label: '回報箱', to: '/feedback', icon: 'chat' },
  { key: 'me', label: '個人清單', to: '/me', icon: 'user' },
  { key: 'eng', label: '工程追蹤', to: '/eng', icon: 'branch' },
  // 自動化規則（docs/design/automations.md）：全員可看；全域規則的新增需 automations.manage（預設全員，只能改自己建立的），管理全部需 automations.manage_all
  { key: 'automations', label: '自動化', to: '/automations', icon: 'zap' },
  { key: 'insights', label: '團隊排程', to: '/insights', icon: 'gantt', capability: 'insights.view' },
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
];

export const TASK_VIEWS = ['list', 'kanban', 'gantt', 'calendar', 'delay-link'] as const;
export type TaskView = (typeof TASK_VIEWS)[number];

export const LAST_TASK_VIEW_KEY = 'ts.lastTaskView';
export const SIDEBAR_PREF_KEY = 'ts.sidebar';
