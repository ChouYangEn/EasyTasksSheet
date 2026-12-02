/**
 * 命令面板與快捷鍵說明的開關狀態（模組層級的小 store）。
 * 全域快捷鍵（shell/useGlobalShortcuts）、頂欄搜尋鈕、面板本身都透過這裡溝通，彼此不互相 import。
 * 面板開啟那一刻記住焦點所在，關閉後由面板把焦點送回去。
 */
import { useSyncExternalStore } from 'react';

/** 命令面板 <dialog> 的標記（全域快捷鍵據此分辨「開著的是面板」還是其他對話框） */
export const PALETTE_ATTR = 'data-command-palette';

export type CommandState = {
  palette: boolean;
  help: boolean;
  /** 每次要求開啟面板都 +1：已開著時再按 Ctrl+K，面板據此把焦點拉回輸入框並全選 */
  nonce: number;
};

let state: CommandState = { palette: false, help: false, nonce: 0 };
let returnTo: HTMLElement | null = null;
const subs = new Set<() => void>();

function set(next: Partial<CommandState>) {
  state = { ...state, ...next };
  subs.forEach((fn) => fn());
}

/** 開啟命令面板（已開著時只把焦點拉回輸入框） */
export function openPalette() {
  if (!state.palette) {
    const a = typeof document !== 'undefined' ? document.activeElement : null;
    returnTo = a instanceof HTMLElement && a !== document.body ? a : null;
  }
  set({ palette: true, help: false, nonce: state.nonce + 1 });
}

export function closePalette() {
  if (state.palette) set({ palette: false });
}

/** 取出（並清掉）面板開啟前的焦點元素 */
export function takeReturnFocus(): HTMLElement | null {
  const el = returnTo;
  returnTo = null;
  return el;
}

/** 開啟快捷鍵說明（同時收起命令面板） */
export function openHelp() {
  set({ help: true, palette: false });
}

export function closeHelp() {
  if (state.help) set({ help: false });
}

export const getCommandState = () => state;

function subscribe(fn: () => void) {
  subs.add(fn);
  return () => {
    subs.delete(fn);
  };
}

export function useCommandState(): CommandState {
  return useSyncExternalStore(subscribe, getCommandState, getCommandState);
}

/** 測試用：回到初始狀態 */
export function resetCommandState() {
  returnTo = null;
  state = { palette: false, help: false, nonce: 0 };
  subs.forEach((fn) => fn());
}
