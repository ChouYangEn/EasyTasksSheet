import { useEffect, useId, useRef } from 'react';
import { NavLink } from 'react-router';
import { openPalette } from '../features/command/store.ts';
import { useCapabilities } from '../lib/permissions.ts';
import { performUndo, useUndoState } from '../lib/undo.ts';
import { Button, Icon } from '../ui/index.ts';
import { visibleSections, type NavSection } from './nav.ts';
import { AdminSection, NavItemLink } from './Sidebar.tsx';

/**
 * 底部分頁列已經有的去處（我的工作、通知、任務）不在「更多」裡重複列；
 * 任務的四個檢視在任務區上方的頁籤切換。
 */
const ON_TAB_BAR = new Set(['me', 'inbox', 'tasks']);

function Section({ section }: { section: NavSection }) {
  const labelId = useId();
  if (section.collapsible) return <AdminSection section={section} collapsed={false} />;
  return (
    <div className="nav-section" role="group" aria-labelledby={labelId}>
      <div className="sidebar-section" id={labelId}>
        {section.label}
      </div>
      {section.entries.map((e) => (
        <NavItemLink key={e.key} entry={e} collapsed={false} />
      ))}
    </div>
  );
}

/**
 * 手機「更多」選單（docs/design/ui-b-p4.md §1）：從右側滑出，
 * 內容是底部分頁列放不下的頁面：團隊近況、回報箱、工具、管理（依權限）、個人設定，以及搜尋。
 * 項目來自 shell/nav.ts 的同一份清單，權限規則與側欄相同。
 * 開啟時焦點移到第一個項目；關閉（Esc、點背景、再點一次「更多」、換頁）由 AppShell 處理。
 */
export function MoreDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const caps = useCapabilities();
  const sections = visibleSections(caps)
    .map((s) => ({ ...s, entries: s.entries.filter((e) => !ON_TAB_BAR.has(e.key)) }))
    .filter((s) => s.entries.length > 0);
  const { canUndo, nextUndoLabel, busy } = useUndoState();
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('.more-search')?.focus();
  }, []);

  return (
    <aside ref={ref} id={id} className="more-drawer" role="dialog" aria-label="更多">
      <div className="more-drawer-head">
        <span className="more-drawer-title">更多</span>
        <Button variant="ghost" iconOnly icon="x" aria-label="關閉選單" onClick={onClose} />
      </div>
      <button
        type="button"
        className="more-search"
        aria-haspopup="dialog"
        onClick={() => {
          onClose();
          openPalette();
        }}
      >
        <Icon name="search" />
        搜尋任務或跳到頁面…
      </button>
      <nav className="sidebar-nav more-drawer-nav" aria-label="更多頁面">
        {sections.map((s) => (
          <Section key={s.key} section={s} />
        ))}
      </nav>
      <div className="more-drawer-foot">
        {/* 手機沒有 Ctrl+Z，頂欄的復原鈕也收起來了：有可以復原的動作時在這裡給一個入口 */}
        {canUndo && (
          <button
            type="button"
            className="nav-item"
            disabled={busy}
            data-testid="more-undo"
            onClick={() => {
              onClose();
              void performUndo('undo');
            }}
          >
            <Icon name="undo" />
            <span className="nav-item-label">復原：{nextUndoLabel ?? '上一步'}</span>
          </button>
        )}
        <NavLink to="/settings" className="nav-item">
          <Icon name="user" />
          <span className="nav-item-label">個人設定</span>
        </NavLink>
      </div>
    </aside>
  );
}
