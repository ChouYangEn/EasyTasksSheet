import { GLOBAL_QUICKADD_ATTR } from './shortcuts.ts';

/**
 * 把頂欄的快速新增叫出來（與快捷鍵 N 相同）。各頁空畫面的「新增任務」按鈕共用（docs/design/ui-b-p7.md §3）。
 * 回傳是否真的找到可輸入的地方。
 */
export function focusGlobalQuickAdd(): boolean {
  if (typeof document === 'undefined') return false;
  const all = Array.from(document.querySelectorAll<HTMLElement>(`[${GLOBAL_QUICKADD_ATTR}]`));
  // 取畫面上看得到的那一個（版面在不同寬度可能各放一個）
  const el = all.find((e) => e.getClientRects().length > 0) ?? null;
  if (!el) return false;
  el.scrollIntoView({ block: 'nearest' });
  el.focus();
  return true;
}
