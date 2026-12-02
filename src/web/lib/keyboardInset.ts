/**
 * 手機螢幕鍵盤（docs/design/ui-b-p4.md §7）。
 *
 * iOS Safari 與新版 Android Chrome 在鍵盤彈出時只縮小 visual viewport，版面（layout viewport）不變，
 * 所以貼在畫面底部的固定元素（新增面板、全螢幕任務詳情的討論輸入框）會被鍵盤蓋住。
 * 這裡量出「版面底部被鍵盤蓋住多少」，寫進根元素的 CSS 變數 `--kb-inset`，需要的元件把自己往上墊；
 * 鍵盤開著時另外在 <html> 標上 data-kb="open"，底部分頁列據此隱藏（不佔鍵盤上方的空間）。
 *
 * 舊版 Android（鍵盤彈出時整個版面跟著縮小）量到的 inset 是 0，固定元素本來就會跟著上移；
 * 這時改用「視窗高度比原本矮很多、而且焦點在輸入框裡」判斷鍵盤開著。
 */
import { useEffect } from 'react';

/** 視窗高度縮小超過這個值才當作鍵盤（網址列收合、分割視窗的小變化不算） */
export const KEYBOARD_MIN_PX = 120;

export type ViewportSample = {
  /** window.innerHeight（layout viewport 高度） */
  layoutHeight: number;
  /** visualViewport.height；不支援時傳 layoutHeight */
  visualHeight: number;
  /** visualViewport.offsetTop；不支援時傳 0 */
  visualOffsetTop: number;
  /** 這個方向（同一個寬度）看過的最大 layoutHeight */
  baselineHeight: number;
  /** 焦點是否在可輸入的元素裡 */
  editing: boolean;
};

/** 版面底部被鍵盤蓋住的高度（px，整數）；沒有蓋住回傳 0 */
export function keyboardInset(s: Pick<ViewportSample, 'layoutHeight' | 'visualHeight' | 'visualOffsetTop'>) {
  const covered = Math.round(s.layoutHeight - s.visualHeight - s.visualOffsetTop);
  return covered >= KEYBOARD_MIN_PX ? covered : 0;
}

/** 螢幕鍵盤是否開著（兩種鍵盤行為都算） */
export function keyboardOpen(s: ViewportSample): boolean {
  if (keyboardInset(s) > 0) return true;
  return s.editing && s.baselineHeight - s.layoutHeight >= KEYBOARD_MIN_PX;
}

function isEditing(): boolean {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  if (el.tagName !== 'INPUT') return false;
  const type = (el as HTMLInputElement).type;
  return !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(type);
}

/** 掛一次（AppShell）：持續把鍵盤狀態寫到 <html>。enabled=false（桌面寬度）時清掉並停止監聽 */
export function useKeyboardInset(enabled: boolean) {
  useEffect(() => {
    const root = document.documentElement;
    const clear = () => {
      root.style.removeProperty('--kb-inset');
      delete root.dataset.kb;
    };
    if (!enabled) return clear;
    const vv = window.visualViewport;
    let baseline = window.innerHeight;
    let width = window.innerWidth;
    const update = () => {
      // 轉向（寬度變了）：重新記基準高度
      if (window.innerWidth !== width) {
        width = window.innerWidth;
        baseline = window.innerHeight;
      }
      baseline = Math.max(baseline, window.innerHeight);
      // 雙指放大時 visual viewport 也會變小，那不是鍵盤：放大期間不量
      const usable = vv != null && vv.scale <= 1.01;
      const sample: ViewportSample = {
        layoutHeight: window.innerHeight,
        visualHeight: usable ? vv.height : window.innerHeight,
        visualOffsetTop: usable ? vv.offsetTop : 0,
        baselineHeight: baseline,
        editing: isEditing(),
      };
      const inset = keyboardInset(sample);
      if (inset > 0) root.style.setProperty('--kb-inset', `${inset}px`);
      else root.style.removeProperty('--kb-inset');
      if (keyboardOpen(sample)) root.dataset.kb = 'open';
      else delete root.dataset.kb;
    };
    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', update);
      clear();
    };
  }, [enabled]);
}
