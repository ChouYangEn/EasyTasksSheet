// 團隊排程（/api/insights；docs/design/admin-oversight.md §4.4）。
// 後端：server/app/features/insights.py、server/app/insights_compute.py。
import { z } from 'zod';
import { TASK_FOCUS } from './tasks.ts';

const dateStr = z.string();

export const insightsTask = z.object({
  id: z.number().int(),
  title: z.string(),
  statusId: z.number().int(),
  assigneeId: z.number().int().nullable(),
  projectId: z.number().int(),
  startDate: dateStr.nullable(),
  dueDate: dateStr.nullable(),
  estimateHours: z.number().nullable(),
  progress: z.number(),
  updatedAt: z.number(),
  isBlocked: z.boolean(),
  blockedByCount: z.number().int(),
  scheduleConflict: z.boolean(),
  delayDays: z.number().int().nullable(),
  projectedEnd: dateStr.nullable(),
});
export type InsightsTask = z.infer<typeof insightsTask>;

export const attentionItem = z.object({
  taskId: z.number().int(),
  // conflict
  delayDays: z.number().int().nullable().optional(),
  shortByDays: z.number().int().nullable().optional(),
  blockerId: z.number().int().nullable().optional(),
  blockerEnd: dateStr.nullable().optional(),
  // blocking
  downstream: z.number().int().optional(),
  // overdue / due-soon
  overdueDays: z.number().int().optional(),
  dueInDays: z.number().int().optional(),
  // stale
  idleDays: z.number().int().optional(),
  lastActivityAt: z.number().optional(),
});
export type AttentionItem = z.infer<typeof attentionItem>;

export const attentionGroup = z.object({
  key: z.enum(TASK_FOCUS),
  /** 全部符合的數量（與 GET /api/tasks?focus= 的筆數一致） */
  count: z.number().int(),
  /** 最多 20 筆 */
  items: z.array(attentionItem),
});
export type AttentionGroup = z.infer<typeof attentionGroup>;

export const workloadCell = z.object({
  count: z.number().int(),
  /** 剩餘工時（依天數比例分配，小數 1 位） */
  hours: z.number(),
  /** 該格有填預估工時的件數 */
  hoursKnown: z.number().int(),
  busy: z.boolean(),
  /** 依到期日近 → 遠 */
  taskIds: z.array(z.number().int()),
});
export type WorkloadCell = z.infer<typeof workloadCell>;

const workloadRow = z.object({
  weeks: z.array(workloadCell),
  unscheduled: z.object({ count: z.number().int(), taskIds: z.array(z.number().int()) }),
});
export type WorkloadRow = z.infer<typeof workloadRow>;

export const workloadMember = workloadRow.extend({
  user: z.object({ id: z.number().int(), username: z.string(), displayName: z.string() }),
});
export type WorkloadMember = z.infer<typeof workloadMember>;

export const insightsWeek = z.object({ start: dateStr, end: dateStr, current: z.boolean() });
export type InsightsWeek = z.infer<typeof insightsWeek>;

export const insightsResponse = z.object({
  today: dateStr,
  thresholds: z.object({
    staleDays: z.number().int(),
    dueSoonDays: z.number().int(),
    busyTasks: z.number().int(),
    busyHours: z.number(),
  }),
  attention: z.array(attentionGroup),
  weeks: z.array(insightsWeek),
  workload: z.object({ members: z.array(workloadMember), unassigned: workloadRow }),
  tasks: z.array(insightsTask),
});
export type InsightsResponse = z.infer<typeof insightsResponse>;
