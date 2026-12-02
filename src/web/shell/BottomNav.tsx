import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { useInboxSummary } from '../features/inbox/api.ts';
import { badgeText } from '../features/inbox/model.ts';
import { Icon, type IconName } from '../ui/index.ts';
import { openAddSheet } from '../lib/addSheet.ts';
import { bottomTabFor, type BottomTab } from './bottomTabs.ts';
import { taskHomePath } from './taskHome.ts';

function Cell({ icon, label, children }: { icon: IconName; label: string; children?: ReactNode }) {
  return (
    <>
      <span className="bottom-nav-icon">
        <Icon name={icon} size={22} />
        {children}
      </span>
      <span className="bottom-nav-label">{label}</span>
    </>
  );
}

/**
 * 手機（< 768px）的底部分頁列：我的 / 任務 / ＋ / 通知 / 更多（docs/design/ui-b-p4.md §1）。
 * - 我的 = 我的工作；任務 = 任務區（上次用的檢視）；＋ = 新增面板；通知 = /inbox（帶未讀數）；
 *   更多 = 打開右側選單（團隊近況、回報箱、工具、管理、個人設定、搜尋）。
 * - 目前所在的那一格以 aria-current 標示；選單開著時改標示「更多」。
 * - 螢幕鍵盤彈出時整列隱藏（shell.css 的 html[data-kb]），不佔鍵盤上方的空間。
 */
export function BottomNav({
  moreOpen,
  moreId,
  onToggleMore,
  onNavigate,
}: {
  moreOpen: boolean;
  /** 「更多」選單的 id（aria-controls） */
  moreId: string;
  onToggleMore: () => void;
  /** 點了某一格（換頁或留在原頁）：外框據此收起「更多」選單 */
  onNavigate: () => void;
}) {
  const { pathname } = useLocation();
  const tab = bottomTabFor(pathname);
  const unread = useInboxSummary().data?.unread ?? 0;
  const badge = badgeText(unread);
  const current = (t: BottomTab) => (tab === t ? 'page' : undefined);
  return (
    <nav className="bottom-nav" aria-label="底部分頁列" data-more-open={moreOpen || undefined}>
      <Link to="/me" className="bottom-nav-item" aria-current={current('me')} onClick={onNavigate}>
        <Cell icon="user" label="我的" />
      </Link>
      <Link
        to={taskHomePath(pathname)}
        className="bottom-nav-item"
        aria-current={current('tasks')}
        onClick={onNavigate}
      >
        <Cell icon="listCheck" label="任務" />
      </Link>
      <button
        type="button"
        className="bottom-nav-item bottom-nav-add"
        aria-label="新增任務"
        aria-haspopup="dialog"
        onClick={(e) => {
          onNavigate();
          openAddSheet(e.currentTarget);
        }}
      >
        <span className="bottom-nav-plus">
          <Icon name="plus" size={24} strokeWidth={2} />
        </span>
      </button>
      <Link
        to="/inbox"
        className="bottom-nav-item"
        aria-current={current('inbox')}
        aria-label={badge ? `通知（${unread} 則未讀）` : undefined}
        onClick={onNavigate}
      >
        <Cell icon="bell" label="通知">
          {badge && (
            <span className="bottom-nav-badge" data-testid="bottom-nav-badge" aria-hidden="true">
              {badge}
            </span>
          )}
        </Cell>
      </Link>
      <button
        type="button"
        className="bottom-nav-item"
        data-current={tab === 'more' || undefined}
        aria-expanded={moreOpen}
        aria-controls={moreOpen ? moreId : undefined}
        aria-haspopup="dialog"
        onClick={onToggleMore}
      >
        <Cell icon="more" label="更多" />
      </button>
    </nav>
  );
}
