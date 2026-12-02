import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { InboxItem } from '../../../shared/notifications.ts';
import { openTask } from '../../lib/openTask.ts';
import { readStorage, writeStorage } from '../../lib/storage.ts';
import { fetchNewer, markInboxRead } from './api.ts';
import { desktopSupport, desktopText, type DesktopSupport } from './model.ts';

/*
 * 瀏覽器桌面通知（docs/design/notifications.md §15.5）：只在「有開著 EasyTasks 分頁」時有效。
 * 用頁面裡的 `new Notification()`，不用 Service Worker / Web Push（152 是自簽憑證，Service Worker 註冊會失敗）。
 * 每個瀏覽器自己記住「要不要跳」（localStorage）；權限由瀏覽器管理。
 * 分頁在前景時不跳（鈴鐺已經看得到）；多個分頁同時開著時以 tag 去重（同一則只留一個系統通知）。
 */

const PREF_KEY = 'easytasks.desktopNotify';
const listeners = new Set<() => void>();

function currentSupport(): DesktopSupport {
  const has = typeof window !== 'undefined' && 'Notification' in window;
  return desktopSupport({
    hasNotification: has,
    isSecureContext: typeof window !== 'undefined' && window.isSecureContext,
    permission: has ? Notification.permission : undefined,
  });
}

function snapshot(): string {
  return `${currentSupport()}|${readStorage(PREF_KEY) === '1' ? 1 : 0}`;
}

function emit() {
  listeners.forEach((fn) => fn());
}

/** 個人設定用：{ support, enabled } */
export function useDesktopNotify(): { support: DesktopSupport; enabled: boolean } {
  const snap = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      // 權限可能在網址列的網站設定被改掉：回到分頁時重新讀
      window.addEventListener('focus', fn);
      return () => {
        listeners.delete(fn);
        window.removeEventListener('focus', fn);
      };
    },
    snapshot,
    snapshot,
  );
  const [support, on] = snap.split('|');
  return { support: support as DesktopSupport, enabled: on === '1' && support === 'granted' };
}

/** 開啟（必要時向瀏覽器要權限）；回傳最後的狀態 */
export async function enableDesktopNotify(): Promise<DesktopSupport> {
  let s = currentSupport();
  if (s === 'default') {
    try {
      await Notification.requestPermission();
    } catch {
      // 舊瀏覽器只支援 callback 形式：忽略
    }
    s = currentSupport();
  }
  if (s === 'granted') writeStorage(PREF_KEY, '1');
  emit();
  return s;
}

export function disableDesktopNotify() {
  writeStorage(PREF_KEY, null);
  emit();
}

function shouldPop(): boolean {
  return (
    currentSupport() === 'granted' && readStorage(PREF_KEY) === '1' && document.visibilityState === 'hidden'
  );
}

function pop(item: InboxItem) {
  const { title, body } = desktopText(item);
  try {
    const n = new Notification(title, { body, tag: `easytasks-inbox-${item.id}` });
    n.onclick = () => {
      window.focus();
      n.close();
      void markInboxRead({ ids: [item.id] }).catch(() => undefined);
      if (item.taskId != null) openTask(item.taskId);
    };
  } catch {
    // 部分瀏覽器（例如 Android Chrome）不允許在頁面直接建立通知：靜默略過
  }
}

/**
 * 鈴鐺掛載：latestId 變大（有新通知）且分頁在背景時，抓新的幾則未讀並跳系統通知。
 * 第一次拿到 latestId 只記住起點（不把舊通知跳出來）。
 */
export function useDesktopPopups(latestId: number | undefined) {
  const seen = useRef<number | null>(null);
  useEffect(() => {
    if (latestId == null) return;
    const prev = seen.current;
    seen.current = Math.max(prev ?? 0, latestId);
    if (prev == null || latestId <= prev || !shouldPop()) return;
    fetchNewer(prev)
      .then((page) => {
        if (!shouldPop()) return;
        // 舊的先跳，最新的在最上面
        [...page.items].reverse().forEach(pop);
      })
      .catch(() => undefined);
  }, [latestId]);
}
