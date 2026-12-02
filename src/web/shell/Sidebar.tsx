import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router';
import { useInboxSummary } from '../features/inbox/api.ts';
import { badgeText } from '../features/inbox/model.ts';
import { useCapabilities } from '../lib/permissions.ts';
import { readStorage, writeStorage } from '../lib/storage.ts';
import { Button, Icon, Tooltip } from '../ui/index.ts';
import {
  ADMIN_NAV_KEY,
  isChildActive,
  isInSection,
  LAST_TASK_VIEW_KEY,
  TASK_VIEWS,
  visibleSections,
  type NavEntry,
  type NavSection,
} from './nav.ts';

const isTaskView = (v: string | null | undefined) => (TASK_VIEWS as readonly string[]).includes(v ?? '');

/**
 * 任務群組標題的去處：人在某個檢視裡就是那個檢視，否則是上次使用的檢視（預設 List）。
 * 不能只讀 localStorage：「上次使用的檢視」是換頁後才寫入的，側欄這時已經畫完，會慢一拍。
 */
function taskHomePath(pathname: string): string {
  const current = pathname.startsWith('/tasks/') ? pathname.split('/')[2] : null;
  if (isTaskView(current)) return `/tasks/${current}`;
  const stored = readStorage(LAST_TASK_VIEW_KEY);
  return `/tasks/${isTaskView(stored) ? stored : 'list'}`;
}

function NavItemLink({ entry, collapsed }: { entry: NavEntry; collapsed: boolean }) {
  // 通知：未讀數與頂欄鈴鐺共用同一個查詢（不會多打一次 API）
  const wantsInbox = entry.badge === 'inbox';
  const summary = useInboxSummary(wantsInbox);
  const unread = wantsInbox ? (summary.data?.unread ?? 0) : 0;
  const badge = badgeText(unread);
  const link = (
    <NavLink
      to={entry.to}
      end={entry.end}
      className="nav-item"
      aria-label={badge ? `${entry.label}（${unread} 則未讀）` : undefined}
    >
      <Icon name={entry.icon} />
      <span className="nav-item-label">{entry.label}</span>
      {badge && (
        <span className="nav-badge" data-testid={`nav-badge-${entry.key}`} aria-hidden="true">
          {badge}
        </span>
      )}
    </NavLink>
  );
  return collapsed ? (
    <Tooltip content={entry.label} placement="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}

/** 任務：標題進入上次使用的檢視；底下一行「清單 · 看板 · 月曆 · 甘特圖」隨時可點 */
function TaskGroup({ entry, collapsed }: { entry: NavEntry; collapsed: boolean }) {
  const { pathname } = useLocation();
  const inGroup = pathname === '/tasks' || pathname.startsWith('/tasks/');
  const children = entry.children ?? [];
  return (
    <div className="nav-group">
      {/* 群組標題不套選取底，只把文字轉為主要色 */}
      <Link
        to={taskHomePath(pathname)}
        className="nav-item"
        data-group-active={inGroup || undefined}
        aria-label={collapsed ? entry.label : undefined}
      >
        <Icon name={entry.icon} />
        <span className="nav-item-label">{entry.label}</span>
      </Link>
      {collapsed ? (
        <div className="nav-flyout" role="group" aria-label={entry.label}>
          <div className="nav-flyout-title">{entry.label}</div>
          {children.map((c) => (
            <NavLink key={c.key} to={c.to} className="nav-item">
              <span>{c.label}</span>
            </NavLink>
          ))}
        </div>
      ) : (
        <div className="nav-sub-row" role="group" aria-label={`${entry.label}的檢視`}>
          {children.map((c, i) => (
            <Fragment key={c.key}>
              {i > 0 && (
                <span className="nav-sub-sep" aria-hidden="true">
                  ·
                </span>
              )}
              <Link
                to={c.to}
                className="nav-sub-link"
                aria-current={pathname === c.to ? 'page' : isChildActive(c, pathname) ? 'true' : undefined}
              >
                {c.label}
              </Link>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 管理區：預設收起（多數時候用不到），點「管理 ›」展開並記住；進入管理頁時自動展開。
 * 側欄只剩圖示時整組收成一個圖示，滑過或點一下浮出項目選單。
 */
function AdminSection({ section, collapsed }: { section: NavSection; collapsed: boolean }) {
  const { pathname } = useLocation();
  const inSection = isInSection(section, pathname);
  const [open, setOpen] = useState(() => readStorage(ADMIN_NAV_KEY) === 'open' || inSection);
  const [pinned, setPinned] = useState(false);
  const itemsId = useId();
  const groupRef = useRef<HTMLDivElement>(null);

  // 換頁：進入管理頁時展開；浮出選單收回
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    if (inSection && !open) setOpen(true);
    if (pinned) setPinned(false);
  }

  useEffect(() => {
    if (!pinned) return;
    const onDown = (e: PointerEvent) => {
      if (!groupRef.current?.contains(e.target as Node)) setPinned(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPinned(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pinned]);

  if (collapsed) {
    return (
      <div className="nav-group" ref={groupRef} data-open={pinned || undefined}>
        <button
          type="button"
          className="nav-item"
          aria-label={section.label}
          aria-haspopup="true"
          aria-expanded={pinned}
          data-group-active={inSection || undefined}
          onClick={() => setPinned((v) => !v)}
        >
          <Icon name={section.icon ?? 'tool'} />
        </button>
        <div className="nav-flyout nav-flyout--up" role="group" aria-label={section.label}>
          <div className="nav-flyout-title">{section.label}</div>
          {section.entries.map((e) => (
            <NavLink key={e.key} to={e.to} end={e.end} className="nav-item">
              <span>{e.label}</span>
            </NavLink>
          ))}
        </div>
      </div>
    );
  }

  const toggle = () => {
    const next = !open;
    setOpen(next);
    writeStorage(ADMIN_NAV_KEY, next ? 'open' : 'closed');
  };
  return (
    <div className="nav-section" role="group" aria-label={section.label}>
      <button
        type="button"
        className="sidebar-section sidebar-section--toggle"
        aria-expanded={open}
        aria-controls={open ? itemsId : undefined}
        onClick={toggle}
      >
        <span>{section.label}</span>
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
      </button>
      {open && (
        <div id={itemsId} className="nav-section-items">
          {section.entries.map((e) => (
            <NavItemLink key={e.key} entry={e} collapsed={false} />
          ))}
        </div>
      )}
    </div>
  );
}

function Section({ section, collapsed, first }: { section: NavSection; collapsed: boolean; first: boolean }) {
  const labelId = useId();
  if (section.collapsible) {
    return (
      <>
        {!first && <div className="sidebar-sep sidebar-sep--section" role="separator" />}
        <AdminSection section={section} collapsed={collapsed} />
      </>
    );
  }
  return (
    <>
      {!first && <div className="sidebar-sep sidebar-sep--section" role="separator" />}
      <div className="nav-section" role="group" aria-labelledby={labelId}>
        <div className="sidebar-section" id={labelId}>
          {section.label}
        </div>
        {section.entries.map((e) =>
          e.children ? (
            <TaskGroup key={e.key} entry={e} collapsed={collapsed} />
          ) : (
            <NavItemLink key={e.key} entry={e} collapsed={collapsed} />
          ),
        )}
      </div>
    </>
  );
}

/**
 * 側邊導覽：我的 / 團隊 / 工具 / 管理 四個區段（docs/design/ui-b-p5.md）。
 * 收合時只留圖示，文字以 tooltip 顯示；任務子項與管理區改為浮出選單。
 */
export function Sidebar({
  collapsed,
  onToggle,
  toggleLabel,
}: {
  collapsed: boolean;
  onToggle: () => void;
  toggleLabel: string;
}) {
  const caps = useCapabilities();
  const sections = visibleSections(caps);
  return (
    <aside className="sidebar" data-collapsed={collapsed || undefined}>
      <div className="sidebar-brand">
        <Icon name="logo" className="sidebar-brand-mark" />
        <span className="sidebar-brand-text">TasksSheets</span>
      </div>
      <nav className="sidebar-nav" aria-label="主要導覽">
        {sections.map((s, i) => (
          <Section key={s.key} section={s} collapsed={collapsed} first={i === 0} />
        ))}
      </nav>
      <div className="sidebar-footer">
        <Tooltip content={collapsed ? toggleLabel : ''} placement="right">
          <Button
            variant="ghost"
            icon={collapsed ? 'chevronsRight' : 'chevronsLeft'}
            onClick={onToggle}
            aria-label={toggleLabel}
            aria-expanded={!collapsed}
          >
            <span className="sidebar-footer-label">{toggleLabel}</span>
          </Button>
        </Tooltip>
      </div>
    </aside>
  );
}
