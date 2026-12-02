import { Navigate, useLocation } from 'react-router';
import { useCurrentUser } from '../../lib/auth.ts';
import { homePath } from '../../lib/homePref.ts';

/**
 * 「/」：登入後的首頁。所有人預設到「我的工作」；管理者以上可在個人設定改成「團隊近況」。
 * 保留 query 與 hash（舊連結 /?task=12 仍會在首頁打開那筆任務）。
 */
export function HomeRedirect() {
  const me = useCurrentUser();
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: homePath(me), search, hash }} replace />;
}

/** 舊網址轉到新位置（保留 query 與 hash），用 replace 不留下上一頁 */
export function LegacyRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation();
  return <Navigate to={{ pathname: to, search, hash }} replace />;
}
