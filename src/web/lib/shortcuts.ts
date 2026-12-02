/**
 * 全域快捷鍵（docs/design/core-shell.md §8）：
 *   N 聚焦 Header 的 QuickAdd；/ 聚焦 FilterBar 搜尋框；G 然後 O/L/K/G/C/F/M/E 前往頁面；[ 收合 Sidebar
 *   （G O 原本到總覽「/」；總覽搬進團隊近況後改到 /team，「/」現在是首頁轉址，docs/design/ui-b-p5.md）
 *   Ctrl+Z 復原、Ctrl+Shift+Z / Ctrl+Y 重做（Mac 用 Cmd；docs/design/undo.md）
 *   Ctrl+K（Mac 用 Cmd）開啟命令面板；? 顯示快捷鍵說明（docs/design/ui-b-p6.md）
 * focus 在輸入框 / 可編輯區時不觸發（保留瀏覽器原生的文字復原）；開著對話框時不觸發；
 * suspendGlobalShortcuts() 可暫停（例如 Kanban 鍵盤拖曳中）。
 */

/** G 序列對應的路由 */
export const GOTO_KEYS: Record<string, string> = {
  o: '/team',
  l: '/tasks/list',
  k: '/tasks/kanban',
  g: '/tasks/gantt',
  c: '/tasks/calendar',
  f: '/feedback',
  m: '/me',
  e: '/eng',
};

/** 標記用的 data 屬性：Header QuickAdd 與 FilterBar 搜尋框 */
export const GLOBAL_QUICKADD_ATTR = 'data-global-quickadd';
export const FILTER_SEARCH_ATTR = 'data-filter-search';

let suspendCount = 0;

/** 暫停全域快捷鍵，回傳恢復函式（可巢狀呼叫） */
export function suspendGlobalShortcuts(): () => void {
  suspendCount += 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    suspendCount -= 1;
  };
}

export const shortcutsSuspended = () => suspendCount > 0;

/** 事件目標是否為可輸入的元素 */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === 'undefined' || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
  }
  return false;
}

export type ShortcutAction =
  | { type: 'focus-quickadd' }
  | { type: 'focus-search' }
  | { type: 'toggle-sidebar' }
  | { type: 'show-help' }
  | { type: 'goto'; path: string };

/**
 * 依按鍵與「上一個按鍵是否為 G（且未逾時）」決定動作（純函式，方便測試）。
 * 回傳 { action, pendingG }：pendingG 表示這次按鍵開啟了 G 序列。
 */
export function resolveShortcut(
  key: string,
  pendingG: boolean,
): { action: ShortcutAction | null; pendingG: boolean } {
  const k = key.length === 1 ? key.toLowerCase() : key;
  if (pendingG) {
    const path = GOTO_KEYS[k];
    return { action: path ? { type: 'goto', path } : null, pendingG: false };
  }
  switch (k) {
    case 'n':
      return { action: { type: 'focus-quickadd' }, pendingG: false };
    case '/':
      return { action: { type: 'focus-search' }, pendingG: false };
    case '[':
      return { action: { type: 'toggle-sidebar' }, pendingG: false };
    case '?':
    case '？':
      return { action: { type: 'show-help' }, pendingG: false };
    case 'g':
      return { action: null, pendingG: true };
    default:
      return { action: null, pendingG: false };
  }
}

/** 復原 / 重做快捷鍵用到的按鍵資訊（KeyboardEvent 的子集，方便測試） */
export type UndoKeyInput = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'> & {
  target?: EventTarget | null;
};

/**
 * 判斷是否為復原 / 重做快捷鍵（純函式）：Ctrl/Cmd+Z 復原；Ctrl/Cmd+Shift+Z、Ctrl/Cmd+Y 重做。
 * 焦點在可編輯元素（input / textarea / select / contenteditable）時回傳 null，讓瀏覽器處理原生文字復原。
 */
export function resolveUndoShortcut(e: UndoKeyInput): 'undo' | 'redo' | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  if (isEditableTarget(e.target ?? null)) return null;
  const k = e.key.toLowerCase();
  if (k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (k === 'y' && !e.shiftKey) return 'redo';
  return null;
}

/** 命令面板快捷鍵用到的按鍵資訊（KeyboardEvent 的子集，方便測試） */
export type PaletteKeyInput = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>;

/**
 * 是否為開啟命令面板的快捷鍵（純函式）：Ctrl+K 或 Cmd+K（不含 Shift / Alt）。
 * 與復原不同，焦點在輸入框裡也要能開（Ctrl+K 在輸入框沒有原生的文字編輯功能）。
 */
export function isPaletteShortcut(e: PaletteKeyInput): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
}
