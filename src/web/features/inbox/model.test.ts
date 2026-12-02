import { describe, expect, it } from 'vitest';
import type { InboxItem, InboxPage } from '../../../shared/notifications.ts';
import { keysForChanges } from '../../lib/sync.ts';
import {
  badgeText,
  bellLabel,
  countNote,
  desktopSupport,
  desktopText,
  eventIcon,
  flattenPages,
  idsToMarkOnOpen,
} from './model.ts';

const item = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: 1,
  event: 'assigned',
  taskId: 10,
  taskTitle: '整理實驗數據',
  actorId: 2,
  actorName: '小明',
  line: '小明 把這個任務指派給你',
  excerpt: null,
  count: 1,
  createdAt: 0,
  readAt: null,
  ...over,
});

const page = (items: InboxItem[], hasMore = false): InboxPage => ({
  items,
  hasMore,
  unread: 0,
  latestId: 0,
});

describe('站內通知中心', () => {
  it('鈴鐺數字與無障礙名稱', () => {
    expect(badgeText(0)).toBeNull();
    expect(badgeText(3)).toBe('3');
    expect(badgeText(100)).toBe('99+');
    expect(bellLabel(2)).toBe('通知（2 則未讀）');
    expect(bellLabel(0)).toBe('通知（沒有未讀）');
  });

  it('事件圖示與合併說明', () => {
    expect(eventIcon('mentioned')).toBe('chat');
    expect(eventIcon('due')).toBe('clock');
    expect(eventIcon('unknown')).toBe('bell');
    expect(countNote(item({ event: 'commented', count: 3 }))).toBe('共 3 則新留言');
    expect(countNote(item({ count: 1 }))).toBeNull();
  });

  it('分頁攤平並去重', () => {
    const a = item({ id: 3 });
    const b = item({ id: 2 });
    expect(flattenPages([page([a, b], true), page([b, item({ id: 1 })])]).map((i) => i.id)).toEqual([
      3, 2, 1,
    ]);
    expect(flattenPages(undefined)).toEqual([]);
  });

  it('點一則時同一任務的未讀一併標為已讀', () => {
    const list = [
      item({ id: 5, taskId: 10 }),
      item({ id: 4, taskId: 11 }),
      item({ id: 3, taskId: 10, readAt: 1 }),
      item({ id: 2, taskId: 10 }),
    ];
    expect(idsToMarkOnOpen(list, list[0]!)).toEqual([5, 2]);
    expect(idsToMarkOnOpen(list, list[2]!)).toEqual([5, 2]);
    expect(idsToMarkOnOpen(list, item({ id: 9, taskId: null }))).toEqual([9]);
    expect(idsToMarkOnOpen(list, item({ id: 9, taskId: null, readAt: 1 }))).toEqual([]);
  });

  it('桌面通知的文字', () => {
    expect(desktopText(item())).toEqual({ title: '小明 把這個任務指派給你', body: '「整理實驗數據」' });
    expect(desktopText(item({ event: 'commented', count: 2, excerpt: '好' })).body).toBe(
      '「整理實驗數據」\n共 2 則新留言\n好',
    );
  });

  it('桌面通知可用性：需要 Notification 與安全連線（略過憑證警告的 https 仍算安全連線）', () => {
    expect(desktopSupport({ hasNotification: false, isSecureContext: true })).toBe('unsupported');
    expect(desktopSupport({ hasNotification: true, isSecureContext: false })).toBe('insecure');
    expect(desktopSupport({ hasNotification: true, isSecureContext: true, permission: 'granted' })).toBe(
      'granted',
    );
    expect(desktopSupport({ hasNotification: true, isSecureContext: true })).toBe('default');
  });

  it('SSE 收到 notification 流水時重抓鈴鐺', () => {
    const keys = keysForChanges(
      [{ id: 1, entityType: 'notification', entityId: 7, action: 'update', actorId: 2, createdAt: 0 }],
      7,
    );
    expect(keys).toEqual([['inbox']]);
  });
});
