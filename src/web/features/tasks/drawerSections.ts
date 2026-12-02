import type { Task } from '../../../shared/tasks.ts';
import type { FieldCol } from './fieldText.ts';
import { formatShortDate, getValue, isEmptyValue, PRIORITY_LABELS } from './model.ts';

/*
 * 任務詳情抽屜的版面規則（docs/design/ui-b-p3.md）：純函式，TaskDrawer.tsx 只負責畫。
 * - 屬性區只留三列，其餘收進「更多屬性」；收合時用一行摘要列出有填值的屬性
 * - 「更多」裡的區塊（依賴、相關任務、自動化）有內容就自動展開
 */

/** 「更多屬性」是否展開（全站共用一個偏好，存 localStorage） */
export const MORE_PROPS_KEY = 'tasksheets.drawer.moreProps';

export type DrawerSectionName = 'deps' | 'relations' | 'automations';

/** 「空的時候也保持展開」的偏好（每個區塊一個，存 localStorage） */
export const sectionPinKey = (name: DrawerSectionName) => `tasksheets.drawer.pin.${name}`;

/**
 * 區塊是否展開：
 * - 這次開抽屜期間使用者親手切換過（override）→ 照使用者的
 * - 否則：有內容（count > 0）就展開，所以有依賴 / 自動化的任務不會漏看；
 *   沒內容時看偏好（pinned：使用者曾在空的區塊按過展開）
 * - hadContent：這次開抽屜期間曾經有過內容。內容被清空（例如移除最後一筆依賴）後仍保持展開，
 *   才不會在使用者操作到一半時把區塊收走（區塊元件被卸載會打斷它進行中的動作，例如「已移除」的復原提示）
 * count 為 undefined 代表還在載入，先當成沒有內容。
 */
export function sectionOpen(
  override: boolean | null,
  count: number | undefined,
  pinned: boolean,
  hadContent = false,
): boolean {
  return override ?? ((count ?? 0) > 0 || pinned || hadContent);
}

/** 切換後要不要改寫偏好：只有空的區塊才記（有內容的區塊每次都會自動展開，收合只影響這一次） */
export function pinAfterToggle(count: number | undefined, nextOpen: boolean): boolean | null {
  return (count ?? 0) > 0 ? null : nextOpen;
}

export type SummaryLookups = { userName: (id: number) => string | undefined };

const TEXT_MAX = 12;
const clip = (s: string) => (s.length > TEXT_MAX ? `${s.slice(0, TEXT_MAX - 1)}…` : s);

/** 預估工時：整數不帶小數（24 小時、1.5 小時） */
const hours = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} 小時`;

function customText(task: Task, col: FieldCol, lk: SummaryLookups, now: number): string | null {
  const v = getValue(task, col);
  if (isEmptyValue(v)) return null;
  const options = col.property?.options ?? [];
  switch (col.kind) {
    case 'checkbox':
      // 沒勾＝預設值，不列；勾了只列欄位名
      return v === true ? col.label : null;
    case 'select': {
      const label = options.find((o) => o.id === v)?.label;
      return label ? `${col.label} ${clip(label)}` : null;
    }
    case 'multi_select': {
      const labels = (v as unknown[])
        .map((id) => options.find((o) => o.id === id)?.label)
        .filter((s): s is string => !!s);
      return labels.length ? `${col.label} ${clip(labels.join('、'))}` : null;
    }
    case 'date':
      return `${col.label} ${formatShortDate(String(v), now)}`;
    case 'person': {
      const name = lk.userName(Number(v));
      return name ? `${col.label} ${clip(name)}` : col.label;
    }
    case 'url':
      // 網址太長，只標出這個欄位有填
      return col.label;
    default:
      return `${col.label} ${clip(String(v))}`;
  }
}

/**
 * 「更多屬性」收合時的摘要：只列不是預設值的屬性（優先度、開始日、預估工時、進度、有填的自訂欄位）。
 * 全部都是預設值時回傳空陣列（畫面改顯示裡面有哪些欄位）。
 */
export function morePropsSummary(
  task: Task,
  custom: FieldCol[],
  lk: SummaryLookups,
  now: number = Date.now(),
): string[] {
  const out: string[] = [];
  if (task.priority !== 'none') out.push(`優先度 ${PRIORITY_LABELS[task.priority]}`);
  if (task.startDate) out.push(`開始 ${formatShortDate(task.startDate, now)}`);
  if (task.estimateHours != null) out.push(`工時 ${hours(task.estimateHours)}`);
  if (task.progress > 0) out.push(`進度 ${task.progress}%`);
  for (const col of custom) {
    const text = customText(task, col, lk, now);
    if (text) out.push(text);
  }
  return out;
}
