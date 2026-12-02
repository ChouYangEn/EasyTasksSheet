/** 手機底部分頁列的四個去處（「＋」是動作，不是頁面） */
export type BottomTab = 'me' | 'tasks' | 'inbox' | 'more';

/** 目前路徑屬於哪一格；不在「我的 / 任務 / 通知」底下的頁面都算「更多」 */
export function bottomTabFor(pathname: string): BottomTab {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (p === '/me' || p.startsWith('/me/')) return 'me';
  if (p === '/tasks' || p.startsWith('/tasks/')) return 'tasks';
  if (p === '/inbox' || p.startsWith('/inbox/')) return 'inbox';
  return 'more';
}
