import { useSyncExternalStore } from 'react';
import { readStorage, writeStorage } from '../../lib/storage.ts';

/** 看板「顯示依賴標示」開關（預設開；記在 localStorage） */
export const SHOW_DEPS_KEY = 'ts.kanban.showDeps';

/** 甘特圖「顯示依賴」開關（預設開；記在 localStorage，docs/design/admin-oversight.md §A3） */
export const GANTT_SHOW_DEPS_KEY = 'ts.gantt.showDeps';

const listeners = new Set<() => void>();
const read = () => readStorage(SHOW_DEPS_KEY) !== '0';
const readGantt = () => readStorage(GANTT_SHOW_DEPS_KEY) !== '0';

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function setShowDependencyMarks(on: boolean) {
  writeStorage(SHOW_DEPS_KEY, on ? null : '0');
  listeners.forEach((fn) => fn());
}

export function useShowDependencyMarks(): boolean {
  return useSyncExternalStore(subscribe, read, read);
}

export function setShowGanttDeps(on: boolean) {
  writeStorage(GANTT_SHOW_DEPS_KEY, on ? null : '0');
  listeners.forEach((fn) => fn());
}

export function useShowGanttDeps(): boolean {
  return useSyncExternalStore(subscribe, readGantt, readGantt);
}
