import type { EngStatus, ManualIssue } from '../../../shared/engManual.ts';
import { isClosedIssue } from '../eng/model.ts';

/** 總覽「工程問題」最多列幾筆 */
export const OVERVIEW_ISSUE_LIMIT = 5;

/**
 * 總覽「工程問題」：未結案筆數與最近更新的幾筆（未結案依狀態類別判斷，見 eng-tracking.md §10）。
 * 只依更新時間排序（新 → 舊），不依負責人或數量排序（product-principles：不排名）。
 */
export function overviewIssues(
  issues: ManualIssue[],
  statuses: EngStatus[],
  limit = OVERVIEW_ISSUE_LIMIT,
): { openCount: number; items: ManualIssue[] } {
  const open = issues.filter((i) => !isClosedIssue(statuses, i.status));
  const items = [...open].sort((a, b) => b.updatedAt - a.updatedAt || b.id - a.id).slice(0, limit);
  return { openCount: open.length, items };
}
