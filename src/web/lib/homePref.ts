import { ROLE_RANK, type UserRole } from '../../shared/users.ts';
import { readStorage, writeStorage } from './storage.ts';

/*
 * 登入後的首頁（docs/design/ui-b-p5.md §4）：
 * 所有人預設是「我的工作」；管理者以上可以在個人設定改成「團隊近況」。
 * 這是個人的版面偏好，不是權限，所以存在這台瀏覽器的 localStorage（依帳號分開），不進資料庫。
 */

export type HomePage = 'me' | 'team';

export const HOME_PATHS: Record<HomePage, string> = { me: '/me', team: '/team' };
export const HOME_LABELS: Record<HomePage, string> = { me: '我的工作', team: '團隊近況' };

type HomeUser = { id: number; role: UserRole };

export const homePrefKey = (userId: number) => `ts.home.${userId}`;

/** 管理者以上才能改首頁（一般成員固定是我的工作） */
export const canChooseHome = (role: UserRole): boolean => ROLE_RANK[role] >= ROLE_RANK.manager;

/** 由儲存值決定首頁；沒有資格選、沒存過或存了不認得的值都回到「我的工作」 */
export function resolveHome(user: HomeUser | null, stored: string | null): HomePage {
  if (!user || !canChooseHome(user.role)) return 'me';
  return stored === 'team' ? 'team' : 'me';
}

export function readHome(user: HomeUser | null): HomePage {
  return resolveHome(user, user ? readStorage(homePrefKey(user.id)) : null);
}

export function writeHome(user: HomeUser, home: HomePage) {
  // 預設值不佔 localStorage：選回「我的工作」就清掉
  writeStorage(homePrefKey(user.id), home === 'team' ? 'team' : null);
}

/** 首頁的路由路徑（不含子路徑前綴，交給 router / navigateTo） */
export const homePath = (user: HomeUser | null): string => HOME_PATHS[readHome(user)];
