/**
 * 團隊排程（/insights）的純邏輯：成員排序、底色級距、原因文字、連結路徑（docs/design/admin-oversight.md §4.4）。
 * 原則（docs/product-principles.md）：列的是任務不是人；成員依姓名排序、不依負載；負載只用中性 / accent 深淺。
 * 連結一律是「路由路徑」（不含 BASE_PATH），交給 <Link> / navigateTo（子路徑部署，HANDOFF §11 第 4a 項）。
 */
import type {
  AttentionGroup,
  AttentionItem,
  InsightsWeek,
  WorkloadMember,
} from '../../../shared/insights.ts';
import type { TaskFocus } from '../../../shared/tasks.ts';
import { shortDate } from '../delay-link/depText.ts';

const collator = new Intl.Collator('zh-Hant');

/** 成員依顯示名稱（zh-Hant 定序）排序，同名依 id；不受負載影響 */
export function sortWorkloadMembers<T extends Pick<WorkloadMember, 'user'>>(members: readonly T[]): T[] {
  return [...members].sort(
    (a, b) => collator.compare(a.user.displayName, b.user.displayName) || a.user.id - b.user.id,
  );
}

/** 底色級距：0 = 無、1 = 1–2 件、2 = 3–5 件、3 = 6 件以上（固定門檻，不是和別人比） */
export function loadLevel(count: number): 0 | 1 | 2 | 3 {
  if (count <= 0) return 0;
  if (count <= 2) return 1;
  if (count <= 5) return 2;
  return 3;
}

/** 「約 18h」：小時取整數 */
export const hoursText = (h: number) => `約 ${Math.round(h)}h`;

/** 預設選第一個數量 > 0 的類別；全部為 0 時 null */
export function defaultAttentionKey(groups: readonly AttentionGroup[]): TaskFocus | null {
  return groups.find((g) => g.count > 0)?.key ?? null;
}

export type Reason = { text: string; detail?: string; tone: 'neutral' | 'warning' | 'overdue' };

/** 「需要留意」每列的原因文字 */
export function reasonText(
  key: TaskFocus,
  item: AttentionItem,
  ctx: { titleOf: (id: number) => string | undefined; today: string },
): Reason {
  switch (key) {
    case 'conflict': {
      const text =
        item.delayDays != null && item.delayDays > 0 ? `預計延後 ${item.delayDays} 天` : '時程衝突';
      const title = item.blockerId != null ? ctx.titleOf(item.blockerId) : undefined;
      const detail = title
        ? `等待「${title}」${item.blockerEnd ? `（預計 ${shortDate(item.blockerEnd, ctx.today)} 完成）` : ''}`
        : undefined;
      return { text, detail, tone: 'warning' };
    }
    case 'blocking':
      return { text: `完成後，有 ${item.downstream ?? 0} 個任務可以往下進行`, tone: 'neutral' };
    case 'overdue':
      return { text: `逾期 ${item.overdueDays ?? 0} 天`, tone: 'overdue' };
    case 'due-soon':
      return { text: item.dueInDays ? `${item.dueInDays} 天後到期` : '今天到期', tone: 'neutral' };
    case 'stale':
      return { text: `${item.idleDays ?? 0} 天沒有更新`, tone: 'neutral' };
    case 'unscheduled':
      return { text: '還沒有開始日與到期日', tone: 'neutral' };
  }
}

/* ── 連結（路由路徑，皆以 /tasks/ 開頭） ── */

export type MemberRef = number | 'none';

export const focusLink = (key: TaskFocus) => `/tasks/list?focus=${key}`;
export const memberListLink = (id: MemberRef) => `/tasks/list?assignee=${id}`;
export const memberGanttLink = (id: MemberRef) => `/tasks/gantt?assignee=${id}&group=assignee`;
/** 未排程任務在甘特圖下方的「未排程」區 */
export const memberUnscheduledLink = (id: MemberRef) => `/tasks/gantt?assignee=${id}`;

/* ── 週 ── */

const md = (d: string) => {
  const [, m, day] = d.split('-');
  return `${Number(m)}/${Number(day)}`;
};

/** 欄標題：本週寫「本週」，其餘「12/7–12/13」 */
export const weekLabel = (w: InsightsWeek) => (w.current ? '本週' : `${md(w.start)}–${md(w.end)}`);

/** 完整日期（<th title>、明細標題）：「11/30–12/6」 */
export const weekRange = (w: InsightsWeek) => `${md(w.start)}–${md(w.end)}`;

/** 明細標題：「本週（11/30–12/6）」或「12/7–12/13」 */
export const weekCaption = (w: InsightsWeek) => (w.current ? `本週（${weekRange(w)}）` : weekRange(w));

/** 任務日期區間的簡短寫法（11/24–12/02、只有一端時單一日期） */
export function taskRangeText(start: string | null, due: string | null, today: string): string {
  if (start && due && start !== due) return `${shortDate(start, today)}–${shortDate(due, today)}`;
  return shortDate(due ?? start, today);
}

/** 剩餘工時（預估 × (100 − 進度) / 100）；沒填估時為 null */
export function remainingHours(t: { estimateHours: number | null; progress: number }): number | null {
  if (t.estimateHours == null) return null;
  const p = Math.min(100, Math.max(0, t.progress));
  return (t.estimateHours * (100 - p)) / 100;
}
