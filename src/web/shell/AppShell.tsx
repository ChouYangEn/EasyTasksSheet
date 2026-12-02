import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Outlet, useLocation, useMatches } from 'react-router';
import { CommandHost } from '../features/command/CommandHost.tsx';
import { TaskDrawer } from '../features/tasks/TaskDrawer.tsx';
import { GlobalOverlays } from '../lib/GlobalOverlays.tsx';
import { useKeyboardInset } from '../lib/keyboardInset.ts';
import { readStorage, useIsMobile, useMediaQuery, writeStorage } from '../lib/storage.ts';
import { useApiOnline } from '../lib/useOnline.ts';
import { Alert } from '../ui/index.ts';
import { AddSheet } from './AddSheet.tsx';
import { BottomNav } from './BottomNav.tsx';
import { Header } from './Header.tsx';
import { MoreDrawer } from './MoreDrawer.tsx';
import { SIDEBAR_PREF_KEY } from './nav.ts';
import { Sidebar } from './Sidebar.tsx';
import { useGlobalShortcuts } from './useGlobalShortcuts.ts';

export type RouteHandle = { title?: string };

/** 由路由 handle.title 取得頁面標題 */
function usePageTitle(): string {
  const matches = useMatches();
  for (let i = matches.length - 1; i >= 0; i--) {
    const title = (matches[i]!.handle as RouteHandle | undefined)?.title;
    if (title) return title;
  }
  return '';
}

/**
 * 已登入後的外框：Sidebar + Header + 內容區，並全域掛載 TaskDrawer 與 GlobalOverlays（T9 用）。
 * 側欄：≥1280 預設展開、1024–1279 預設收合（手動切換存 localStorage）；
 * 768–1023 固定收合、展開為覆蓋式。
 * 手機（<768，docs/design/ui-b-p4.md）：沒有側欄，改成底部分頁列（我的 / 任務 / ＋ / 通知 / 更多）；
 * 「更多」從右側滑出其餘頁面的選單，「＋」從底部滑出新增面板。
 */
export function AppShell() {
  const title = usePageTitle();
  const location = useLocation();
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const isWide = useMediaQuery('(min-width: 1280px)');
  const isMobile = useIsMobile();
  const moreId = useId();
  const moreReturn = useRef<HTMLElement | null>(null);
  const [pref, setPref] = useState(() => readStorage(SIDEBAR_PREF_KEY));
  const [overlayOpen, setOverlayOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const online = useApiOnline();

  const desktopCollapsed = pref ? pref === 'collapsed' : !isWide;
  const collapsed = isDesktop ? desktopCollapsed : !overlayOpen;
  const overlay = !isDesktop && overlayOpen;
  const moreOpen = isMobile && overlayOpen;
  useKeyboardInset(isMobile);

  // 手機「更多」選單：關閉後焦點回到開啟它的按鈕（底部分頁列的「更多」）
  const closeOverlay = useCallback(() => {
    setOverlayOpen(false);
    const back = moreReturn.current;
    moreReturn.current = null;
    if (back?.isConnected) requestAnimationFrame(() => back.focus());
  }, []);
  const toggleMore = useCallback(() => {
    if (overlayOpen) return closeOverlay();
    const a = document.activeElement;
    moreReturn.current = a instanceof HTMLElement && a !== document.body ? a : null;
    setOverlayOpen(true);
  }, [overlayOpen, closeOverlay]);

  const toggleSidebar = useCallback(() => {
    if (isDesktop) {
      const next = desktopCollapsed ? 'expanded' : 'collapsed';
      writeStorage(SIDEBAR_PREF_KEY, next);
      setPref(next);
    } else if (isMobile) toggleMore();
    else setOverlayOpen((v) => !v);
  }, [isDesktop, isMobile, desktopCollapsed, toggleMore]);

  useGlobalShortcuts(toggleSidebar);

  // 覆蓋式側欄：換頁後自動收回；Esc 關閉
  const [lastPath, setLastPath] = useState(location.pathname);
  if (lastPath !== location.pathname) {
    setLastPath(location.pathname);
    if (overlayOpen) setOverlayOpen(false);
  }
  useEffect(() => {
    if (!overlay) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      closeOverlay();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [overlay, closeOverlay]);

  useEffect(() => {
    document.title = title ? `${title} — TasksSheets` : 'TasksSheets';
  }, [title]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [notice]);

  return (
    <div
      className="shell"
      data-collapsed={collapsed || undefined}
      data-overlay={overlay || undefined}
      data-mobile={isMobile || undefined}
    >
      <a href="#main" className="skip-link sr-only-focusable">
        跳至主要內容
      </a>
      {!isMobile && (
        <div className="shell-sidebar-slot">
          <Sidebar
            collapsed={collapsed}
            onToggle={toggleSidebar}
            toggleLabel={collapsed ? '展開側欄' : '收合側欄'}
          />
        </div>
      )}
      {overlay && <div className="sidebar-backdrop" onClick={closeOverlay} aria-hidden="true" />}
      {/* 手機「更多」選單開著時，後面的頁面不可操作（底部分頁列與選單本身仍可用） */}
      <div className="shell-main" inert={moreOpen || undefined}>
        <Header title={title} mobile={isMobile} onPasswordChanged={() => setNotice('密碼已更新')} />
        <main id="main" className="shell-content" tabIndex={-1}>
          {(!online || notice) && (
            <div className="shell-banner flex flex-col gap-2">
              {!online && <Alert tone="warning">連線中斷，正在重試…</Alert>}
              {notice && (
                <Alert tone="success" onClose={() => setNotice(null)}>
                  {notice}
                </Alert>
              )}
            </div>
          )}
          <Outlet />
        </main>
      </div>
      {isMobile && (
        <>
          {moreOpen && <MoreDrawer id={moreId} onClose={closeOverlay} />}
          <BottomNav
            moreOpen={moreOpen}
            moreId={moreId}
            onToggleMore={toggleMore}
            onNavigate={() => setOverlayOpen(false)}
          />
          <AddSheet />
        </>
      )}
      <TaskDrawer />
      <GlobalOverlays />
      <CommandHost />
    </div>
  );
}

/** 一般頁面的內容容器（內距 24px） */
export function PageLayout() {
  return (
    <div className="page">
      <Outlet />
    </div>
  );
}
