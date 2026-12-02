import { useSyncExternalStore } from 'react';
import { LAST_PROJECT_KEY, parseStoredProjectId } from '../../lib/quickParse.ts';
import { readStorage, writeStorage } from '../../lib/storage.ts';

/**
 * 「上次用快速新增建立任務的專案」：記在 localStorage（每個瀏覽器各自記），
 * 畫面上所有快速新增共用同一份，任何一個建立任務後其他的立即跟著更新。
 */
const listeners = new Set<() => void>();

const read = () => parseStoredProjectId(readStorage(LAST_PROJECT_KEY));

export function rememberLastProject(projectId: number) {
  if (read() === projectId) return;
  writeStorage(LAST_PROJECT_KEY, String(projectId));
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useLastProject(): number | null {
  return useSyncExternalStore(subscribe, read, () => null);
}
