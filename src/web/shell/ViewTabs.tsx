import { useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, useLocation } from 'react-router';
import { Icon, Tooltip, type IconName } from '../ui/index.ts';
import { DELAY_LINK_PATH, type TaskView } from './nav.ts';
import { ViewTabsActionsContext } from './viewTabsContext.ts';

/** 頂層檢視（順序與側欄「任務」底下那一行一致） */
const VIEWS: { key: TaskView; label: string; icon: IconName }[] = [
  { key: 'list', label: '清單', icon: 'list' },
  { key: 'kanban', label: '看板', icon: 'kanban' },
  { key: 'calendar', label: '月曆', icon: 'calendar' },
  { key: 'gantt', label: '甘特圖', icon: 'gantt' },
];

/**
 * 各任務檢視把自己的控制項（分組、時間刻度…）放進 ViewTabs 右側：
 *   <ViewTabsActions><Select … /></ViewTabsActions>
 */
export function ViewTabsActions({ children }: { children: ReactNode }) {
  const el = useContext(ViewTabsActionsContext);
  return el ? createPortal(children, el) : null;
}

/**
 * 甘特圖頁上的「延遲鏈」入口。延遲鏈原本是頂層檢視頁籤，現在掛在甘特圖底下
 * （docs/design/ui-b-p5.md §5）；網址 /tasks/delay-link 不變，帶著目前的篩選過去。
 */
export function DelayLinkEntry() {
  const { search } = useLocation();
  return (
    <Tooltip content="看誰在等誰完成：整條依賴鏈與最長的延遲路徑">
      <Link
        to={{ pathname: DELAY_LINK_PATH, search }}
        className="ui-btn ui-btn--ghost ui-btn--sm view-tabs-entry"
        data-testid="gantt-delay-link"
      >
        <Icon name="link" />
        延遲鏈
      </Link>
    </Tooltip>
  );
}

/**
 * 清單 / 看板 / 月曆 / 甘特圖切換；為路由連結，切換時保留目前 query string（篩選不重置）。
 * 在延遲鏈頁時，甘特圖後面多一段「› 延遲鏈」，看得出自己在甘特圖底下、也能一鍵回甘特圖。
 */
export function ViewTabs({ actionsRef }: { actionsRef: (el: HTMLDivElement | null) => void }) {
  const { search, pathname } = useLocation();
  const onDelayLink = pathname.replace(/\/+$/, '') === DELAY_LINK_PATH;
  return (
    <div className="view-tabs">
      <nav className="view-tabs-nav" aria-label="任務檢視">
        {VIEWS.map((v) => (
          <NavLink
            key={v.key}
            to={{ pathname: `/tasks/${v.key}`, search }}
            className="view-tab"
            data-parent-active={(v.key === 'gantt' && onDelayLink) || undefined}
          >
            <Icon name={v.icon} />
            {v.label}
          </NavLink>
        ))}
        {onDelayLink && (
          <>
            <Icon name="chevronRight" size={14} className="view-tab-crumb" aria-hidden="true" />
            <NavLink to={{ pathname: DELAY_LINK_PATH, search }} className="view-tab">
              <Icon name="link" />
              延遲鏈
            </NavLink>
          </>
        )}
      </nav>
      <div ref={actionsRef} className="view-tabs-actions" />
    </div>
  );
}
