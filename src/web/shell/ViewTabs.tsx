import { useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link, NavLink, useLocation } from 'react-router';
import { useIsMobile } from '../lib/storage.ts';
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
 *
 * 手機（< 768px，docs/design/ui-b-p4.md §6）：右側的控制項（分組、顏色、時間刻度、延遲鏈入口…）放不下，
 * 改收進頁籤列右端的「⋯」；點開是一張往下展開的小面板，控制項仍是同一批元件（只是換了擺放的位置），
 * 所以收起再打開不會遺失狀態。頁籤本身放不下時可以橫向滑動，「⋯」固定在右端不會被擠走。
 */
export function ViewTabs({ actionsRef }: { actionsRef: (el: HTMLDivElement | null) => void }) {
  const { search, pathname } = useLocation();
  const onDelayLink = pathname.replace(/\/+$/, '') === DELAY_LINK_PATH;
  const mobile = useIsMobile();
  const [optionsOpen, setOptionsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const open = mobile && optionsOpen;

  // 換檢視（路徑變了）就收起
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    if (optionsOpen) setOptionsOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Element | null;
      if (!t || rootRef.current?.contains(t)) return;
      // 面板裡的控制項自己開的浮層（下拉選單、日期、欄位面板）掛在 body 底下，點它們不算點外面
      if (t.closest?.('[role="listbox"], [role="menu"], [role="dialog"], .tl-pop')) return;
      setOptionsOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (!rootRef.current?.contains(e.target as Node)) return;
      e.preventDefault();
      setOptionsOpen(false);
      moreRef.current?.focus();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="view-tabs" ref={rootRef}>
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
      {mobile && (
        <button
          ref={moreRef}
          type="button"
          className="view-tabs-more"
          aria-label="檢視選項"
          aria-haspopup="true"
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          data-testid="view-tabs-more"
          onClick={() => setOptionsOpen((v) => !v)}
        >
          <Icon name="more" size={20} strokeWidth={2.5} />
        </button>
      )}
      <div
        ref={actionsRef}
        id={panelId}
        className="view-tabs-actions"
        data-open={open || undefined}
        role={mobile ? 'group' : undefined}
        aria-label={mobile ? '檢視選項' : undefined}
      />
    </div>
  );
}
