import { createBrowserRouter, type RouteObject } from 'react-router';
import { LoginPage } from './features/auth/LoginPage.tsx';
import { InboxPage } from './features/inbox/InboxPage.tsx';
import { PersonalPage } from './features/personal/PersonalPage.tsx';
import { HomeRedirect, LegacyRedirect } from './features/team/redirects.tsx';
import { LEGACY_REDIRECTS } from './features/team/tabs.ts';
import { TeamLayout } from './features/team/TeamLayout.tsx';
import { ListPage } from './features/tasks/ListPage.tsx';
import { PageLayout, type RouteHandle } from './shell/AppShell.tsx';
import { NotFoundPage } from './shell/NotFoundPage.tsx';
import { RequireAuth } from './shell/RequireAuth.tsx';
import { TaskAreaLayout, TaskIndexRedirect } from './shell/TaskAreaLayout.tsx';
import { BASE_PATH } from './lib/base.ts';
import { lazyPage } from './lib/lazyPage.tsx';

/*
 * 進入時才載入的頁面（docs/design/ui-b-p7.md）。首頁那一包只留登入、我的工作、通知、任務清單與外框；
 * 其餘頁面點進去才下載：載入中顯示骨架，載入失敗（例如網站剛更新）顯示「重新整理」。
 * 側欄與命令面板的頁面清單在 shell/nav.ts，只記路徑與名稱，不受影響。
 */
const PRELOAD = { preload: true };

// 一般成員會用到的頁面：開站後閒下來時先在背景抓好（lib/lazyPage.tsx 的 preloadLazyPages）
const AutomationsPage = lazyPage(
  () => import('./features/automations/AutomationsPage.tsx'),
  (m) => m.AutomationsPage,
  PRELOAD,
);
const DelayLinkPage = lazyPage(
  () => import('./features/delay-link/DelayLinkPage.tsx'),
  (m) => m.DelayLinkPage,
  PRELOAD,
);
const EngPage = lazyPage(
  () => import('./features/eng/EngPage.tsx'),
  (m) => m.EngPage,
  PRELOAD,
);
const FeedbackPage = lazyPage(
  () => import('./features/feedback/FeedbackPage.tsx'),
  (m) => m.FeedbackPage,
  PRELOAD,
);
const GanttPage = lazyPage(
  () => import('./features/gantt/GanttPage.tsx'),
  (m) => m.GanttPage,
  PRELOAD,
);
const InsightsPage = lazyPage(
  () => import('./features/insights/InsightsPage.tsx'),
  (m) => m.InsightsPage,
  PRELOAD,
);
const KanbanPage = lazyPage(
  () => import('./features/kanban/KanbanPage.tsx'),
  (m) => m.KanbanPage,
  PRELOAD,
);
const OverviewPage = lazyPage(
  () => import('./features/overview/OverviewPage.tsx'),
  (m) => m.OverviewPage,
  PRELOAD,
);
const SettingsPage = lazyPage(
  () => import('./features/settings/SettingsPage.tsx'),
  (m) => m.SettingsPage,
  PRELOAD,
);
const CalendarPage = lazyPage(
  () => import('./features/task-calendar/CalendarPage.tsx'),
  (m) => m.CalendarPage,
  PRELOAD,
);

// 管理頁：只有管理者會進來，不預抓
const AdminUsersPage = lazyPage(
  () => import('./features/admin/AdminUsersPage.tsx'),
  (m) => m.AdminUsersPage,
);
const DataPage = lazyPage(
  () => import('./features/admin/DataPage.tsx'),
  (m) => m.DataPage,
);
const PermissionsPage = lazyPage(
  () => import('./features/admin/PermissionsPage.tsx'),
  (m) => m.PermissionsPage,
);
const SyncPage = lazyPage(
  () => import('./features/admin/SyncPage.tsx'),
  (m) => m.SyncPage,
);
const AuditPage = lazyPage(
  () => import('./features/audit/AuditPage.tsx'),
  (m) => m.AuditPage,
);
const IntegrationsPage = lazyPage(
  () => import('./features/integrations/IntegrationsPage.tsx'),
  (m) => m.IntegrationsPage,
);

const h = (title: string): RouteHandle => ({ title });

/**
 * 全部頁面路由（core 一次註冊；各頁元件位於 features/<track>/，由各軌道實作）。
 * 任務區 /tasks/* 由 TaskAreaLayout 提供 ViewTabs + FilterBar。
 *
 * 導覽重組（docs/design/ui-b-p5.md，內有新舊網址對照表）：
 * - 「/」是首頁轉址：預設到我的工作（/me），管理者以上可在個人設定改成團隊近況（/team）
 * - 原「總覽」搬到 /team、原「團隊排程」（/insights）搬到 /team/schedule，舊網址自動轉過去
 */
export const routes: RouteObject[] = [
  { path: '/login', element: <LoginPage />, handle: h('登入') },
  {
    path: '/',
    element: <RequireAuth />,
    children: [
      {
        element: <PageLayout />,
        children: [
          { index: true, element: <HomeRedirect /> },
          { path: 'me', element: <PersonalPage />, handle: h('我的工作') },
          { path: 'inbox', element: <InboxPage />, handle: h('通知') },
          {
            path: 'team',
            element: <TeamLayout />,
            handle: h('團隊近況'),
            children: [
              { index: true, element: <OverviewPage /> },
              { path: 'schedule', element: <InsightsPage /> },
            ],
          },
          { path: 'feedback', element: <FeedbackPage />, handle: h('回報箱') },
          { path: 'settings', element: <SettingsPage />, handle: h('個人設定') },
          { path: 'eng', element: <EngPage />, handle: h('工程追蹤') },
          { path: 'automations', element: <AutomationsPage />, handle: h('自動化') },
          // 舊網址（/insights、/overview）→ 團隊近況的對應頁籤
          ...Object.entries(LEGACY_REDIRECTS).map(([from, to]) => ({
            path: from.slice(1),
            element: <LegacyRedirect to={to} />,
          })),
          { path: 'admin/users', element: <AdminUsersPage />, handle: h('成員管理') },
          { path: 'admin/data', element: <DataPage />, handle: h('資料管理') },
          { path: 'admin/data/sync', element: <SyncPage />, handle: h('資料同步') },
          { path: 'admin/permissions', element: <PermissionsPage />, handle: h('權限設定') },
          { path: 'admin/integrations', element: <IntegrationsPage />, handle: h('通知與串聯') },
          { path: 'admin/audit', element: <AuditPage />, handle: h('稽核紀錄') },
          { path: '*', element: <NotFoundPage />, handle: h('找不到頁面') },
        ],
      },
      {
        path: 'tasks',
        element: <TaskAreaLayout />,
        handle: h('任務'),
        children: [
          { index: true, element: <TaskIndexRedirect /> },
          { path: 'list', element: <ListPage />, handle: h('任務') },
          { path: 'kanban', element: <KanbanPage />, handle: h('任務') },
          { path: 'gantt', element: <GanttPage />, handle: h('任務') },
          { path: 'calendar', element: <CalendarPage />, handle: h('任務') },
          // 延遲鏈：不再是頂層檢視頁籤，從甘特圖頁的入口進來；網址維持不變
          { path: 'delay-link', element: <DelayLinkPage />, handle: h('任務') },
        ],
      },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(routes, { basename: BASE_PATH || '/' });
