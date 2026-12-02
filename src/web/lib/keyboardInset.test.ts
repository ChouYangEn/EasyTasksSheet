import { describe, expect, it } from 'vitest';
import { keyboardInset, keyboardOpen, type ViewportSample } from './keyboardInset.ts';

const base: ViewportSample = {
  layoutHeight: 844,
  visualHeight: 844,
  visualOffsetTop: 0,
  baselineHeight: 844,
  editing: false,
};

describe('keyboardInset', () => {
  it('沒有鍵盤：0', () => {
    expect(keyboardInset(base)).toBe(0);
    expect(keyboardOpen(base)).toBe(false);
  });

  it('iOS / 新版 Android：只有 visual viewport 變矮，蓋住的高度就是差值', () => {
    const s = { ...base, visualHeight: 508, editing: true };
    expect(keyboardInset(s)).toBe(336);
    expect(keyboardOpen(s)).toBe(true);
  });

  it('頁面被往上推（visual viewport 有位移）時扣掉位移', () => {
    expect(keyboardInset({ ...base, visualHeight: 508, visualOffsetTop: 100 })).toBe(236);
    // 位移後底部其實沒有被蓋住
    expect(keyboardInset({ ...base, visualHeight: 508, visualOffsetTop: 336 })).toBe(0);
  });

  it('網址列收合之類的小變化不算鍵盤', () => {
    expect(keyboardInset({ ...base, visualHeight: 790 })).toBe(0);
    expect(keyboardOpen({ ...base, visualHeight: 790, editing: true })).toBe(false);
  });

  it('回傳整數（visual viewport 的高度可能有小數）', () => {
    expect(keyboardInset({ ...base, visualHeight: 500.4 })).toBe(344);
  });

  it('舊版 Android：整個版面縮小，inset 是 0，但焦點在輸入框時算鍵盤開著', () => {
    const s = { ...base, layoutHeight: 500, visualHeight: 500 };
    expect(keyboardInset(s)).toBe(0);
    expect(keyboardOpen({ ...s, editing: true })).toBe(true);
    // 沒有在輸入：只是視窗變矮（例如分割視窗）
    expect(keyboardOpen({ ...s, editing: false })).toBe(false);
  });
});
