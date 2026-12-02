import type { InboxItem, InboxPage } from '../../../shared/notifications.ts';
import type { IconName } from '../../ui/index.ts';

/*
 * 站內通知中心的純函式（docs/design/notifications.md §15）。
 */

/** 鈴鐺上的數字：0 不顯示、超過 99 顯示 99+ */
export function badgeText(unread: number): string | null {
  if (unread <= 0) return null;
  return unread > 99 ? '99+' : String(unread);
}

/** 鈴鐺的無障礙名稱 */
export function bellLabel(unread: number): string {
  return unread > 0 ? `通知（${unread} 則未讀）` : '通知（沒有未讀）';
}

const EVENT_ICONS: Record<string, IconName> = {
  assigned: 'user',
  mentioned: 'chat',
  commented: 'chat',
  completed: 'checkCircle',
  due: 'clock',
  rule: 'zap',
};

export function eventIcon(event: string): IconName {
  return EVENT_ICONS[event] ?? 'bell';
}

/** 合併後的補充說明（例：「共 3 則新留言」） */
export function countNote(item: Pick<InboxItem, 'event' | 'count'>): string | null {
  if (item.count <= 1) return null;
  return item.event === 'commented' ? `共 ${item.count} 則新留言` : `共 ${item.count} 則`;
}

/** 分頁清單攤平並去重（同一則可能因為新留言合併而換了 id，舊 id 會從伺服器消失） */
export function flattenPages(pages: readonly InboxPage[] | undefined): InboxItem[] {
  const seen = new Set<number>();
  const out: InboxItem[] = [];
  for (const p of pages ?? [])
    for (const it of p.items) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      out.push(it);
    }
  return out;
}

/** 點一則通知時一併標為已讀的 id：同一任務所有未讀的（看了任務就等於看過這些更新） */
export function idsToMarkOnOpen(items: readonly InboxItem[], clicked: InboxItem): number[] {
  if (clicked.taskId == null) return clicked.readAt == null ? [clicked.id] : [];
  const ids = items.filter((i) => i.taskId === clicked.taskId && i.readAt == null).map((i) => i.id);
  if (clicked.readAt == null && !ids.includes(clicked.id)) ids.push(clicked.id);
  return ids;
}

/** 桌面通知的標題與內文 */
export function desktopText(item: InboxItem): { title: string; body: string } {
  const note = countNote(item);
  const parts = [`「${item.taskTitle}」`];
  if (note) parts.push(note);
  if (item.excerpt) parts.push(item.excerpt);
  return { title: item.line, body: parts.join('\n') };
}

/** 桌面通知可用性（docs/design/notifications.md §15.5：Notification API 在略過憑證警告的 https 頁面仍可用；不用 Service Worker） */
export type DesktopSupport = 'unsupported' | 'insecure' | 'default' | 'granted' | 'denied';

export function desktopSupport(env: {
  hasNotification: boolean;
  isSecureContext: boolean;
  permission?: NotificationPermission;
}): DesktopSupport {
  if (!env.hasNotification) return 'unsupported';
  if (!env.isSecureContext) return 'insecure';
  return env.permission ?? 'default';
}
