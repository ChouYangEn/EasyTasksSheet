/**
 * 手機「＋」新增面板的開關（docs/design/ui-b-p4.md §3）。
 * 底部分頁列的「＋」直接呼叫 openAddSheet()；快捷鍵 N 與各頁空畫面的「新增任務」
 * 經由 lib/quickAddFocus.ts 的 focusGlobalQuickAdd()（手機寬度時改開這個面板）。
 */
import { useSyncExternalStore } from 'react';

let open = false;
let returnTo: HTMLElement | null = null;
const subs = new Set<() => void>();

function emit() {
  subs.forEach((fn) => fn());
}

/** 開啟新增面板。returnTo：關閉後把焦點還給誰（預設是目前有焦點的元素） */
export function openAddSheet(back?: HTMLElement | null) {
  if (open) return;
  const active = document.activeElement;
  returnTo =
    back !== undefined ? back : active instanceof HTMLElement && active !== document.body ? active : null;
  open = true;
  emit();
}

export function closeAddSheet() {
  if (!open) return;
  open = false;
  emit();
}

/** 取出（並清掉）開啟前的焦點元素 */
export function takeAddSheetReturnFocus(): HTMLElement | null {
  const el = returnTo;
  returnTo = null;
  return el;
}

const subscribe = (fn: () => void) => {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
};
const snapshot = () => open;

export function useAddSheetOpen(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
