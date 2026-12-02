import { Link, NavLink, Outlet } from 'react-router';
import { useCurrentUser } from '../../lib/auth.ts';
import { canChooseHome, readHome } from '../../lib/homePref.ts';
import { useCapabilities } from '../../lib/permissions.ts';
import { visibleTeamTabs } from './tabs.ts';
import './team.css';

/**
 * 團隊近況（/team）：把原本分在兩頁的「總覽」與「團隊排程」放成同一頁的兩個頁籤。
 * 這裡只有外層（頁籤列）；兩頁的內容各自在 features/overview、features/insights，沒有改動。
 */
export function TeamLayout() {
  const caps = useCapabilities();
  const me = useCurrentUser();
  const tabs = visibleTeamTabs(caps);
  // 管理者以上可以把這頁設成首頁；還沒設的人給一個不顯眼的入口
  const offerHome = me != null && canChooseHome(me.role) && readHome(me) !== 'team';
  return (
    <div className="team-page">
      <div className="team-tabs">
        <nav className="view-tabs-nav" aria-label="團隊近況">
          {tabs.map((t) => (
            <NavLink key={t.key} to={t.to} end={t.end} className="view-tab">
              {t.label}
            </NavLink>
          ))}
        </nav>
        {offerHome && (
          <Link to="/settings#home" className="team-home-link">
            設為我的首頁
          </Link>
        )}
      </div>
      <Outlet />
    </div>
  );
}
