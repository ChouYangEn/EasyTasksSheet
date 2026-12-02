import { Icon, Kbd } from '../../ui/index.ts';
import { isMacPlatform, modKeyLabel } from './model.ts';
import { openPalette } from './store.ts';
import './command.css';

/**
 * 頂欄的搜尋入口：長得像輸入框的按鈕，點了開命令面板（等同 Ctrl+K），用滑鼠的人也找得到。
 * 窄螢幕（< 1280px）縮成圖示按鈕。
 */
export function SearchButton() {
  const mod = modKeyLabel();
  return (
    <button
      type="button"
      className="header-search"
      aria-label="搜尋或跳到…"
      aria-haspopup="dialog"
      aria-keyshortcuts={isMacPlatform() ? 'Meta+K' : 'Control+K'}
      title={`搜尋任務或跳到頁面（${mod}+K）`}
      onClick={openPalette}
    >
      <Icon name="search" />
      <span className="header-search-text">搜尋或跳到…</span>
      <span className="header-search-kbd" aria-hidden="true">
        <Kbd>{mod}</Kbd>
        <Kbd>K</Kbd>
      </span>
    </button>
  );
}
