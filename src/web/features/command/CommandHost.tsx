import { CommandPalette } from './CommandPalette.tsx';
import { ShortcutHelp } from './ShortcutHelp.tsx';

/**
 * 命令面板與快捷鍵說明的掛載點（由 AppShell 掛一次；已登入的頁面都有）。
 * 開關狀態在 store.ts：Ctrl+K / ? 由 shell/useGlobalShortcuts 觸發，頂欄的 SearchButton 也呼叫同一個 store。
 * 面板排在說明之前：從面板開啟說明時，面板先把焦點還給原本的元素，說明關閉後才回得去。
 */
export function CommandHost() {
  return (
    <>
      <CommandPalette />
      <ShortcutHelp />
    </>
  );
}
