import { readStorage } from '../lib/storage.ts';
import { LAST_TASK_VIEW_KEY, TASK_VIEWS } from './nav.ts';

const isTaskView = (v: string | null | undefined) => (TASK_VIEWS as readonly string[]).includes(v ?? '');

/**
 * 「任務」的去處（側欄的任務群組標題、手機底部分頁列的「任務」）：
 * 人在某個檢視裡就是那個檢視，否則是上次使用的檢視（預設清單）。
 * 不能只讀 localStorage：「上次使用的檢視」是換頁後才寫入的，導覽這時已經畫完，會慢一拍。
 */
export function taskHomePath(pathname: string): string {
  const current = pathname.startsWith('/tasks/') ? pathname.split('/')[2] : null;
  if (isTaskView(current)) return `/tasks/${current}`;
  const stored = readStorage(LAST_TASK_VIEW_KEY);
  return `/tasks/${isTaskView(stored) ? stored : 'list'}`;
}
