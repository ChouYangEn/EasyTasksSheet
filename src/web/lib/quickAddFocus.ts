import { openAddSheet } from './addSheet.ts';
import { GLOBAL_QUICKADD_ATTR } from './shortcuts.ts';
import { MOBILE_QUERY } from './storage.ts';

/**
 * 把頂欄的快速新增叫出來。快捷鍵 N 與各頁空畫面的「新增任務」按鈕共用（docs/design/ui-b-p7.md §3）。
 * 手機寬度（< 768px）沒有頂欄的快速新增框，改成打開底部的新增面板（docs/design/ui-b-p4.md §3）；
 * 面板關閉後焦點回到呼叫當下有焦點的元素（通常就是那顆按鈕）。
 * 回傳是否真的找到可輸入的地方。
 */
export function focusGlobalQuickAdd(): boolean {
  if (typeof document === 'undefined') return false;
  if (window.matchMedia?.(MOBILE_QUERY).matches) {
    openAddSheet();
    return true;
  }
  const all = Array.from(document.querySelectorAll<HTMLElement>(`[${GLOBAL_QUICKADD_ATTR}]`));
  // 取畫面上看得到的那一個（版面在不同寬度可能各放一個）
  const el = all.find((e) => e.getClientRects().length > 0) ?? null;
  if (!el) return false;
  el.scrollIntoView({ block: 'nearest' });
  el.focus();
  return true;
}
