import {
  deriveFeedbackStatus,
  FEEDBACK_KINDS,
  FEEDBACK_STATUSES,
  type FeedbackItem,
  type FeedbackKind,
  type FeedbackStatus,
  type FeedbackUpdateInput,
} from '../../../shared/feedback.ts';

/** 頁面篩選（存於 URL：kind、status 逗號分隔） */
export type FeedbackFilters = {
  kind: FeedbackKind | null;
  status: FeedbackStatus[];
};

export function readFilters(sp: URLSearchParams): FeedbackFilters {
  const kind = sp.get('kind');
  const status = (sp.get('status') ?? '')
    .split(',')
    .filter((s): s is FeedbackStatus => (FEEDBACK_STATUSES as readonly string[]).includes(s));
  return {
    kind: (FEEDBACK_KINDS as readonly string[]).includes(kind ?? '') ? (kind as FeedbackKind) : null,
    status: [...new Set(status)],
  };
}

/** 把篩選寫回 URLSearchParams（保留其他參數，如 task） */
export function writeFilters(sp: URLSearchParams, filters: FeedbackFilters): URLSearchParams {
  const next = new URLSearchParams(sp);
  if (filters.kind) next.set('kind', filters.kind);
  else next.delete('kind');
  if (filters.status.length) next.set('status', filters.status.join(','));
  else next.delete('status');
  return next;
}

export const hasFilters = (f: FeedbackFilters) => f.kind != null || f.status.length > 0;

export function applyFilters(items: FeedbackItem[], f: FeedbackFilters): FeedbackItem[] {
  return items.filter(
    (i) => (f.kind == null || i.kind === f.kind) && (f.status.length === 0 || f.status.includes(i.status)),
  );
}

export type FeedbackGroups = Record<FeedbackStatus, FeedbackItem[]>;

/** 依狀態分群並排序：待處理（建立新→舊）、已轉任務（轉換新→舊）、已解決（更新新→舊） */
export function groupItems(items: FeedbackItem[]): FeedbackGroups {
  const groups: FeedbackGroups = { open: [], converted: [], resolved: [] };
  for (const item of items) groups[item.status].push(item);
  groups.open.sort((a, b) => b.createdAt - a.createdAt || b.id - a.id);
  groups.converted.sort(
    (a, b) => (b.convertedAt ?? b.updatedAt) - (a.convertedAt ?? a.updatedAt) || b.id - a.id,
  );
  groups.resolved.sort((a, b) => b.updatedAt - a.updatedAt || b.id - a.id);
  return groups;
}

/** 樂觀更新：在前端套用 PATCH 並以與後端相同規則推導狀態 */
export function applyPatch(item: FeedbackItem, patch: FeedbackUpdateInput, now = Date.now()): FeedbackItem {
  const { resolved, ...fields } = patch;
  const next = { ...item, ...fields, updatedAt: now } as FeedbackItem;
  const isResolved = resolved ?? item.status === 'resolved';
  next.status = deriveFeedbackStatus(isResolved, next.taskId);
  return next;
}

/** 可否修改（編輯、解決、刪除）：回報者本人，或有 feedback.manage */
export const canModify = (item: FeedbackItem, meId: number | null | undefined, canManage: boolean) =>
  canManage || (meId != null && item.reporterId === meId);

/** 可否轉成任務：有權限、尚未轉換（或轉出的任務已刪除）、未解決 */
export const canConvert = (item: FeedbackItem, canManage: boolean) =>
  canManage && item.status !== 'resolved' && (item.taskId == null || !!item.taskDeleted);

/** 轉成任務對話框的預填描述：回報內容 + 來源說明（回報人、回報日） */
export function convertDescription(item: FeedbackItem, reporter: string | null | undefined): string {
  const d = new Date(item.createdAt);
  const when = `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  const source = `（來自回報箱，回報人：${reporter || '—'}，${when} 回報）`;
  return item.body.trim() ? `${item.body.trim()}\n\n${source}` : source;
}
