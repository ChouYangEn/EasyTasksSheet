import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { openHelp, openPalette, PALETTE_ATTR } from '../features/command/store.ts';
import { focusGlobalQuickAdd } from '../lib/quickAddFocus.ts';
import {
  FILTER_SEARCH_ATTR,
  isEditableTarget,
  isPaletteShortcut,
  resolveShortcut,
  resolveUndoShortcut,
  shortcutsSuspended,
} from '../lib/shortcuts.ts';
import { performUndo, undoManager } from '../lib/undo.ts';

const G_TIMEOUT_MS = 1200;

/** 掛載全域快捷鍵（N、/、?、G 序列、[、Ctrl+K、Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y） */
export function useGlobalShortcuts(toggleSidebar: () => void) {
  const navigate = useNavigate();
  const toggleRef = useRef(toggleSidebar);
  useEffect(() => {
    toggleRef.current = toggleSidebar;
  });

  useEffect(() => {
    let pendingG = false;
    let timer: number | undefined;
    // Ctrl+K / Cmd+K：開啟命令面板。焦點在輸入框裡也要能開，而不少輸入框（例如頂欄快速新增）會
    // stopPropagation，所以在 capture 階段攔；開著其他對話框、鍵盤拖曳中、輸入法組字中不觸發。
    const onPaletteKey = (e: KeyboardEvent) => {
      if (e.isComposing || !isPaletteShortcut(e) || shortcutsSuspended()) return;
      const dialog = document.querySelector('dialog[open]');
      if (dialog && !dialog.hasAttribute(PALETTE_ATTR)) return;
      e.preventDefault();
      e.stopPropagation();
      openPalette();
    };
    const onKey = (e: KeyboardEvent) => {
      const undoKind = e.defaultPrevented || e.isComposing ? null : resolveUndoShortcut(e);
      if (undoKind) {
        if (shortcutsSuspended() || document.querySelector('dialog[open]')) return;
        const { canUndo, canRedo, busy } = undoManager.getSnapshot();
        // 沒有可復原 / 重做的項目時不攔截（不 preventDefault）
        if (!(undoKind === 'undo' ? canUndo : canRedo)) return;
        e.preventDefault();
        if (!busy) void performUndo(undoKind);
        return;
      }
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      if (shortcutsSuspended() || isEditableTarget(e.target)) return;
      if (document.querySelector('dialog[open]')) return;
      const res = resolveShortcut(e.key, pendingG);
      pendingG = res.pendingG;
      window.clearTimeout(timer);
      if (pendingG) timer = window.setTimeout(() => (pendingG = false), G_TIMEOUT_MS);
      const action = res.action;
      if (!action) return;
      e.preventDefault();
      switch (action.type) {
        case 'focus-quickadd':
          // 桌面：聚焦頂欄的快速新增；手機：打開底部新增面板
          focusGlobalQuickAdd();
          break;
        case 'focus-search':
          document.querySelector<HTMLElement>(`[${FILTER_SEARCH_ATTR}]`)?.focus();
          break;
        case 'toggle-sidebar':
          toggleRef.current();
          break;
        case 'goto':
          navigate(action.path);
          break;
        case 'show-help':
          openHelp();
          break;
      }
    };
    window.addEventListener('keydown', onPaletteKey, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onPaletteKey, true);
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(timer);
    };
  }, [navigate]);
}
