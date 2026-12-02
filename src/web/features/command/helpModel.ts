/**
 * 快捷鍵說明表（按 ? 開啟）的內容。這裡是「現有快捷鍵的總表」，按鍵本身仍由各頁自己處理；
 * 新增或修改快捷鍵時請同步更新這張表（docs/design/ui-b-p6.md「快捷鍵說明」）。
 *
 * keys 的寫法：`+` 同時按、空白 = 依序按（例如 `G K`）、` / ` = 任一種都可以；`Mod` 依平台顯示 Ctrl 或 ⌘。
 */
import { GOTO_KEYS } from '../../lib/shortcuts.ts';
import type { PageItem } from './model.ts';

export type ShortcutRow = { keys: string; desc: string };
export type ShortcutSection = { key: string; title: string; note?: string; rows: ShortcutRow[] };

/** 一種按法：steps 依序按；每個 step 是同時按的鍵 */
export type KeyCombo = { steps: string[][] };

/** 解析 keys 字串成「幾種按法」；mod 為平台的修飾鍵名稱（Ctrl / ⌘） */
export function parseKeys(keys: string, mod: string): KeyCombo[] {
  return keys
    .split(' / ')
    .map((alt) => alt.trim())
    .filter(Boolean)
    .map((alt) => ({
      steps: alt.split(' ').map((step) => step.split('+').map((k) => (k === 'Mod' ? mod : k))),
    }));
}

/** 給螢幕閱讀器念的按法文字，例如「Ctrl+K」「G 然後 K」「Ctrl+Shift+Z 或 Ctrl+Y」 */
export function keysText(keys: string, mod: string): string {
  return parseKeys(keys, mod)
    .map((c) => c.steps.map((s) => s.join('+')).join(' 然後 '))
    .join(' 或 ');
}

/** 「G 然後 X」跳頁：由 GOTO_KEYS 與登入者看得到的頁面產生（頁面名稱來自導覽，改名會自動跟上） */
export function gotoRows(
  pages: readonly Pick<PageItem, 'to' | 'label'>[],
  keys: Record<string, string> = GOTO_KEYS,
): ShortcutRow[] {
  const rows: ShortcutRow[] = [];
  for (const [key, path] of Object.entries(keys)) {
    const page = pages.find((p) => p.to === path);
    if (page) rows.push({ keys: `G ${key.toUpperCase()}`, desc: page.label });
  }
  return rows;
}

const GLOBAL_ROWS: ShortcutRow[] = [
  { keys: 'Mod+K', desc: '搜尋任務、跳到頁面、常用動作' },
  { keys: '?', desc: '顯示這張快捷鍵說明' },
  { keys: 'N', desc: '快速新增任務（游標移到頂欄的新增框）' },
  { keys: '/', desc: '搜尋目前的任務檢視（任務區的篩選列）' },
  { keys: '[', desc: '收合 / 展開側欄' },
  { keys: 'Mod+Z', desc: '復原自己剛才的操作' },
  { keys: 'Mod+Shift+Z / Mod+Y', desc: '重做' },
  { keys: 'Esc', desc: '關閉最上層的選單、對話框或任務詳情' },
];

const PAGE_SECTIONS: ShortcutSection[] = [
  {
    key: 'list',
    title: '任務清單',
    rows: [
      { keys: '↑ / ↓ / ← / →', desc: '在儲存格之間移動' },
      { keys: 'Enter / F2', desc: '編輯目前的儲存格' },
      { keys: 'Space', desc: '開啟該列的任務詳情；在拖曳把手上為拿起 / 放下' },
      { keys: 'Delete', desc: '清空目前的儲存格' },
      { keys: 'F6', desc: '在清單與任務詳情之間切換' },
    ],
  },
  {
    key: 'kanban',
    title: '看板',
    rows: [
      { keys: '↑ / ↓ / ← / →', desc: '在卡片之間移動' },
      { keys: 'Enter', desc: '開啟任務詳情' },
      { keys: 'Space', desc: '拿起卡片，方向鍵移動，再按一次放下（Esc 取消）' },
      { keys: 'A', desc: '在目前這一欄新增任務' },
    ],
  },
  {
    key: 'gantt',
    title: '甘特圖',
    rows: [
      { keys: '↑ / ↓', desc: '在任務列之間移動' },
      { keys: 'Enter', desc: '開啟任務詳情' },
      { keys: 'Shift+← / Shift+→', desc: '整條往前 / 往後移一天' },
      { keys: 'Alt+← / Alt+→', desc: '到期日提前 / 延後一天' },
      { keys: 'Alt+Shift+← / Alt+Shift+→', desc: '開始日提前 / 延後一天' },
      { keys: 'D', desc: '設定開始日與到期日' },
      { keys: 'T', desc: '回到今天' },
      { keys: '1 / 2 / 3', desc: '切換日 / 週 / 月刻度' },
      { keys: 'U', desc: '展開未排程的任務' },
    ],
  },
  {
    key: 'calendar',
    title: '月曆',
    rows: [
      { keys: 'PageUp / PageDown', desc: '上一個 / 下一個期間' },
      { keys: 'T', desc: '回到今天' },
      { keys: 'Enter', desc: '開啟任務詳情' },
      { keys: 'D', desc: '設定開始日與到期日' },
      { keys: 'Alt+← / Alt+→', desc: '整條往前 / 往後移一天' },
      { keys: 'Alt+↑ / Alt+↓', desc: '整條往前 / 往後移一週' },
    ],
  },
  {
    key: 'personal',
    title: '個人待辦',
    rows: [
      { keys: 'C', desc: '新增個人待辦' },
      { keys: 'Alt+↑ / Alt+↓', desc: '待辦上移 / 下移一格' },
      { keys: 'Delete', desc: '刪除目前的待辦' },
    ],
  },
  {
    key: 'feedback',
    title: '回報箱',
    rows: [
      { keys: 'C', desc: '新增回報' },
      { keys: 'R', desc: '解決 / 重新開啟（焦點在回報卡片上）' },
      { keys: 'T', desc: '轉成任務（焦點在回報卡片上）' },
    ],
  },
  {
    key: 'drawer',
    title: '任務詳情',
    rows: [
      { keys: 'D', desc: '複製這個任務' },
      { keys: 'Mod+Enter', desc: '儲存描述' },
      { keys: 'Esc', desc: '關閉任務詳情' },
    ],
  },
];

/** 說明表的全部區塊；pages 為登入者可前往的頁面（決定「跳頁」列出哪些） */
export function shortcutSections(pages: readonly Pick<PageItem, 'to' | 'label'>[]): ShortcutSection[] {
  const goto = gotoRows(pages);
  return [
    { key: 'global', title: '全站', note: '游標在輸入框裡時，單一字母的快捷鍵不會觸發。', rows: GLOBAL_ROWS },
    ...(goto.length > 0
      ? [{ key: 'goto', title: '跳頁', note: '先按 G，再按下面的字母。', rows: goto }]
      : []),
    ...PAGE_SECTIONS,
  ];
}
