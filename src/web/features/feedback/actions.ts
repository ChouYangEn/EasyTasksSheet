import { createContext, useContext } from 'react';
import type { FeedbackItem } from '../../../shared/feedback.ts';
import type { MenuItem } from '../../ui/index.ts';
import { canConvert, canModify } from './model.ts';

export const kindTone = (kind: FeedbackItem['kind']) => (kind === 'problem' ? 'orange' : 'blue');

/** 卡片共用的項目動作（由 FeedbackPage 提供） */
export type FeedbackActions = {
  /** 開啟詳情（可修改者為編輯，否則唯讀） */
  edit: (item: FeedbackItem) => void;
  /** 開啟「轉成任務」對話框 */
  convert: (item: FeedbackItem) => void;
  toggleResolved: (item: FeedbackItem) => void;
  remove: (item: FeedbackItem) => void;
  /** 目前使用者 id 與是否有 feedback.manage（決定能否修改他人的回報） */
  meId: number | null;
  canManage: boolean;
  /** 可轉成任務：feedback.manage 且 tasks.edit */
  mayConvert: boolean;
};

export const FeedbackActionsContext = createContext<FeedbackActions | null>(null);

export function useFeedbackActions(): FeedbackActions {
  const ctx = useContext(FeedbackActionsContext);
  if (!ctx) throw new Error('useFeedbackActions 必須在 FeedbackActionsContext 內使用');
  return ctx;
}

/** 項目的 ⋯ 選單：編輯 / 查看、轉成任務…、標記已解決 / 重新開啟、刪除（依權限） */
export function itemMenu(item: FeedbackItem, actions: FeedbackActions): MenuItem[] {
  const resolved = item.status === 'resolved';
  const mine = canModify(item, actions.meId, actions.canManage);
  const items: MenuItem[] = [
    { key: 'edit', label: mine ? '編輯' : '查看', onSelect: () => actions.edit(item) },
  ];
  if (canConvert(item, actions.mayConvert))
    items.push({ key: 'convert', label: '轉成任務…', onSelect: () => actions.convert(item) });
  if (mine)
    items.push(
      {
        key: 'resolve',
        label: resolved ? '重新開啟' : '標記已解決',
        onSelect: () => actions.toggleResolved(item),
      },
      { key: 'sep', separator: true },
      { key: 'delete', label: '刪除', danger: true, onSelect: () => actions.remove(item) },
    );
  return items;
}

/**
 * 卡片的單鍵操作（focus 在卡片本身時）：Enter 開啟、R 解決 / 重新開啟、T 轉成任務。回傳是否已處理。
 */
export function handleItemKey(key: string, item: FeedbackItem, actions: FeedbackActions): boolean {
  switch (key.length === 1 ? key.toLowerCase() : key) {
    case 'Enter':
      actions.edit(item);
      return true;
    case 'r':
      if (!canModify(item, actions.meId, actions.canManage)) return false;
      actions.toggleResolved(item);
      return true;
    case 't':
      if (!canConvert(item, actions.mayConvert)) return false;
      actions.convert(item);
      return true;
    default:
      return false;
  }
}
