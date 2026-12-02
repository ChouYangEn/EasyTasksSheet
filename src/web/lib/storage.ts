import { useEffect, useState } from 'react';

/** localStorage 讀寫（無法使用時靜默忽略） */
export function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string | null) {
  try {
    if (value == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // 忽略
  }
}

/** 監聽 media query，例如 useMediaQuery('(min-width: 1280px)') */
export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, [query]);
  return matches;
}

/** 手機外殼的寬度門檻：小於 768px（底部分頁列、全螢幕任務詳情、清單卡片；docs/design/ui-b-p4.md） */
export const MOBILE_QUERY = '(max-width: 767px)';

/** 目前是否為手機寬度（< 768px） */
export const useIsMobile = (): boolean => useMediaQuery(MOBILE_QUERY);
