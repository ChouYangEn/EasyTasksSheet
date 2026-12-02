import { createBrowserRouter, type RouteObject } from 'react-router';
import { AdminUsersPage } from './features/admin/AdminUsersPage.tsx';
import { DataPage } from './features/admin/DataPage.tsx';
import { DelayLinkPage } from './features/delay-link/DelayLinkPage.tsx';
import { PermissionsPage } from './features/admin/PermissionsPage.tsx';
import { IntegrationsPage } from './features/integrations/IntegrationsPage.tsx';
import { SyncPage } from './features/admin/SyncPage.tsx';
import { AuditPage } from './features/audit/AuditPage.tsx';
import { AutomationsPage } from './features/automations/AutomationsPage.tsx';
import { LoginPage } from './features/auth/LoginPage.tsx';
import { EngPage } from './features/eng/EngPage.tsx';
import { FeedbackPage } from './features/feedback/FeedbackPage.tsx';
import { GanttPage } from './features/gantt/GanttPage.tsx';
import { InboxPage } from './features/inbox/InboxPage.tsx';
import { InsightsPage } from './features/insights/InsightsPage.tsx';
import { KanbanPage } from './features/kanban/KanbanPage.tsx';
import { OverviewPage } from './features/overview/OverviewPage.tsx';
import { PersonalPage } from './features/personal/PersonalPage.tsx';
import { SettingsPage } from './features/settings/SettingsPage.tsx';
import { CalendarPage } from './features/task-calendar/CalendarPage.tsx';
import { HomeRedirect, LegacyRedirect } from './features/team/redirects.tsx';
import { LEGACY_REDIRECTS } from './features/team/tabs.ts';
import { TeamLayout } from './features/team/TeamLayout.tsx';
import { ListPage } from './features/tasks/ListPage.tsx';
import { PageLayout, type RouteHandle } from './shell/AppShell.tsx';
import { NotFoundPage } from './shell/NotFoundPage.tsx';
import { RequireAuth } from './shell/RequireAuth.tsx';
import { TaskAreaLayout, TaskIndexRedirect } from './shell/TaskAreaLayout.tsx';
import { BASE_PATH } from './lib/base.ts';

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
