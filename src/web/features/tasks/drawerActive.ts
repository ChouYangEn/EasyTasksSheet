import { createContext, useContext } from 'react';

/**
 * 任務抽屜是否仍在使用中（false = 正在刪除 / 已刪除本任務，或關閉後的離場動畫期間）。
 * 非使用中的抽屜不再抓取 / 重抓子資源（相關任務、依賴、自動化、待辦清單、活動歷史、討論串）：
 * 剛刪除的任務若被重抓只會得到 404（lib/sync.ts 另有排除條件，這裡是補強）。
 */
export const DrawerActiveContext = createContext(true);

export const useDrawerActive = () => useContext(DrawerActiveContext);
