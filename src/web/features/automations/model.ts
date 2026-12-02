import type {
  AutomationAction,
  AutomationConditions,
  AutomationRule,
  AutomationRuleInput,
  AutomationScope,
  AutomationTrigger,
  RunStatus,
  ScheduledTriggerType,
  StatusCategory,
  TriggerType,
} from '../../../shared/automations.ts';
import { DUE_SOON_MAX_DAYS, SCHEDULED_TRIGGER_TYPES } from '../../../shared/automations.ts';
import { TASK_PRIORITY_LABELS, type TaskPriority } from '../../../shared/tasks.ts';
import { actionDef, type Lookups } from './actions.ts';

/*
 * 自動化規則的純邏輯（docs/design/automations.md）：把規則組成一句中文、表單草稿 ↔ API 格式、檢查、快速規則。
 */

export const TRIGGER_LABELS: Record<TriggerType, string> = {
  status_changed: '狀態改變時',
  assignee_changed: '被指派時',
  task_created: '建立任務時',
  due_soon: '到期日前幾天（未完成）',
  overdue: '已逾期（過了到期日仍未完成）',
  start_reached: '開始日到了（未完成）',
};

/** 日期觸發（到期 / 逾期 / 開始日）：每天固定時間檢查一次，不是即時觸發 */
export function isScheduledTrigger(type: TriggerType | string): type is ScheduledTriggerType {
  return (SCHEDULED_TRIGGER_TYPES as readonly string[]).includes(type);
}

/** 預設的「到期前幾天」 */
export const DEFAULT_DUE_SOON_DAYS = 1;

export const CATEGORY_LABELS: Record<StatusCategory, string> = {
  todo: '任何待處理類狀態',
  doing: '任何進行中類狀態',
  done: '任何完成類狀態',
};

const CATEGORY_SENTENCE: Record<StatusCategory, string> = {
  todo: '待處理類的狀態',
  doing: '進行中類的狀態',
  done: '完成',
};

export const RUN_STATUS_LABELS: Record<RunStatus, string> = {
  success: '成功',
  failed: '失敗',
  skipped: '略過',
};

export const RUN_STATUS_TONES: Record<RunStatus, 'success' | 'danger' | 'warning'> = {
  success: 'success',
  failed: 'danger',
  skipped: 'warning',
};

// ── 狀態選項的編碼（單一下拉同時表示「任何」「某類別」「某狀態」）──

/** 'any' | 'cat:done' | 's:4' */
export type StatusPick = string;

export function encodeStatusPick(
  statusId: number | null | undefined,
  category?: StatusCategory | null,
): StatusPick {
  if (category) return `cat:${category}`;
  if (statusId != null) return `s:${statusId}`;
  return 'any';
}

export function decodeStatusPick(v: StatusPick): {
  statusId: number | null;
  category: StatusCategory | null;
} {
  if (v.startsWith('cat:')) return { statusId: null, category: v.slice(4) as StatusCategory };
  if (v.startsWith('s:')) return { statusId: Number(v.slice(2)), category: null };
  return { statusId: null, category: null };
}

// ── 句子 ──────────────────────────────────────────

/** 規則裡「某個任務」的稱呼：所屬任務 = 本任務 */
export function taskNoun(id: number | null | undefined, lk: Lookups, ownerTaskId: number | null): string {
  if (id != null && ownerTaskId != null && id === ownerTaskId) return '本任務';
  return `「${lk.taskTitle(id)}」`;
}

function subject(trigger: AutomationTrigger, scope: AutomationScope, lk: Lookups, owner: number | null) {
  if (scope === 'task') return taskNoun(trigger.taskId, lk, owner);
  // 日期觸發讀成「當任務到期前 1 天且未完成」
  return isScheduledTrigger(trigger.type) ? '任務' : '任何任務';
}

export function describeTrigger(
  trigger: AutomationTrigger,
  scope: AutomationScope,
  lk: Lookups,
  ownerTaskId: number | null = null,
): string {
  const who = subject(trigger, scope, lk, ownerTaskId);
  switch (trigger.type) {
    case 'status_changed': {
      const from = trigger.fromStatusId != null ? `從「${lk.statusName(trigger.fromStatusId)}」` : '';
      const to = trigger.toCategory
        ? CATEGORY_SENTENCE[trigger.toCategory]
        : trigger.toStatusId != null
          ? `「${lk.statusName(trigger.toStatusId)}」`
          : null;
      if (trigger.toCategory === 'done') return `當${who}${from}變成完成`;
      if (to) return `當${who}的狀態${from}變成${to}`;
      return from ? `當${who}的狀態${from}改成其他狀態` : `當${who}的狀態改變`;
    }
    case 'assignee_changed':
      return trigger.assigneeId != null
        ? `當${who}被指派給 ${lk.userName(trigger.assigneeId)}`
        : `當${who}被指派給某人`;
    case 'task_created':
      return '當有新任務建立';
    case 'due_soon': {
      const n = trigger.days ?? DEFAULT_DUE_SOON_DAYS;
      return n === 0 ? `當${who}到期當天且未完成` : `當${who}到期前 ${n} 天且未完成`;
    }
    case 'overdue':
      return `當${who}已逾期且未完成`;
    case 'start_reached':
      return `當${who}的開始日到了且未完成`;
    default:
      return `當發生「${String((trigger as { type: string }).type)}」`;
  }
}

export function describeConditions(c: AutomationConditions | undefined, lk: Lookups): string {
  if (!c) return '';
  const parts: string[] = [];
  if (c.projectIds?.length)
    parts.push(`專案是${c.projectIds.map((id) => `「${lk.projectName(id)}」`).join('或')}`);
  if (c.assigneeIds?.length)
    parts.push(`負責人是${c.assigneeIds.map((id) => (id == null ? '未指派' : lk.userName(id))).join('或')}`);
  if (c.priorities?.length)
    parts.push(`優先度是${c.priorities.map((p) => TASK_PRIORITY_LABELS[p as TaskPriority] ?? p).join('或')}`);
  if (c.property?.optionIds.length) {
    const pid = c.property.propertyId;
    parts.push(
      `「${lk.propertyName(pid)}」含${c.property.optionIds.map((o) => `「${lk.optionLabel(pid, o)}」`).join('或')}`,
    );
  }
  return parts.join('、');
}

export function actionTarget(
  a: AutomationAction,
  trigger: AutomationTrigger,
  scope: AutomationScope,
  lk: Lookups,
  ownerTaskId: number | null,
): string {
  if ((a.target ?? 'trigger') === 'task') return taskNoun(a.taskId, lk, ownerTaskId);
  // 單一任務規則的「觸發的任務」就是被監看的那個任務
  if (scope === 'task') return taskNoun(trigger.taskId, lk, ownerTaskId);
  return '該任務';
}

export function describeAction(
  a: AutomationAction,
  trigger: AutomationTrigger,
  scope: AutomationScope,
  lk: Lookups,
  ownerTaskId: number | null = null,
): string {
  const def = actionDef(a.type);
  return def.describe(a, def.hasTarget ? actionTarget(a, trigger, scope, lk, ownerTaskId) : '', lk);
}

/** 整條規則的一句話：「當「B」變成完成，就把本任務設為「完成」」 */
export function ruleSentence(
  r: Pick<AutomationRule, 'trigger' | 'conditions' | 'actions' | 'scope' | 'taskId'>,
  lk: Lookups,
  viewerTaskId: number | null = r.taskId,
): string {
  const cond = describeConditions(r.conditions, lk);
  const actions = r.actions.map((a) => describeAction(a, r.trigger, r.scope, lk, viewerTaskId));
  return `${describeTrigger(r.trigger, r.scope, lk, viewerTaskId)}${cond ? `（${cond}）` : ''}，就${actions.join('，並')}`;
}

// ── 表單草稿 ──────────────────────────────────────

export type RuleDraft = {
  name: string;
  enabled: boolean;
  scope: AutomationScope;
  /** 單一任務規則所屬任務 */
  taskId: number | null;
  trigger: AutomationTrigger;
  conditions: AutomationConditions;
  actions: AutomationAction[];
};

export function emptyDraft(
  scope: AutomationScope,
  ownerTaskId: number | null,
  doneStatusId: number | null,
): RuleDraft {
  return {
    name: '',
    enabled: true,
    scope,
    taskId: scope === 'task' ? ownerTaskId : null,
    trigger: {
      type: 'status_changed',
      ...(scope === 'task' ? { taskId: null } : {}),
      fromStatusId: null,
      toStatusId: null,
      toCategory: 'done',
    },
    conditions: {},
    actions: [newAction('set_status', scope, ownerTaskId, doneStatusId)],
  };
}

/** 新增一個動作：單一任務規則預設作用在本任務，全域規則預設作用在觸發的任務 */
export function newAction(
  type: string,
  scope: AutomationScope,
  ownerTaskId: number | null,
  doneStatusId: number | null,
): AutomationAction {
  const def = actionDef(type);
  const base: AutomationAction = { type, ...def.defaults({ doneStatusId }) };
  if (!def.hasTarget) return base;
  return scope === 'task' && ownerTaskId != null
    ? { ...base, target: 'task', taskId: ownerTaskId }
    : { ...base, target: 'trigger' };
}

/** 換動作類型：保留目標，其餘換成新類型的預設值 */
export function changeActionType(
  a: AutomationAction,
  type: string,
  doneStatusId: number | null,
): AutomationAction {
  const def = actionDef(type);
  const base: AutomationAction = { type, ...def.defaults({ doneStatusId }) };
  if (!def.hasTarget) return base;
  return a.target === 'task' ? { ...base, target: 'task', taskId: a.taskId } : { ...base, target: 'trigger' };
}

export function draftFromRule(r: AutomationRule): RuleDraft {
  return {
    name: r.name,
    enabled: r.enabled,
    scope: r.scope,
    taskId: r.taskId,
    trigger: { ...r.trigger },
    conditions: { ...r.conditions },
    actions: r.actions.map((a) => ({ ...a })),
  };
}

/** 只送該觸發類型需要的欄位 */
export function cleanTrigger(t: AutomationTrigger, scope: AutomationScope): AutomationTrigger {
  const out: AutomationTrigger = { type: t.type };
  if (scope === 'task') out.taskId = t.taskId ?? null;
  if (t.type === 'status_changed') {
    out.fromStatusId = t.fromStatusId ?? null;
    out.toCategory = t.toCategory ?? null;
    out.toStatusId = out.toCategory ? null : (t.toStatusId ?? null);
  } else if (t.type === 'assignee_changed') {
    out.assigneeId = t.assigneeId ?? null;
  } else if (t.type === 'due_soon') {
    out.days = t.days ?? DEFAULT_DUE_SOON_DAYS;
  }
  return out;
}

export function cleanConditions(c: AutomationConditions): AutomationConditions {
  const out: AutomationConditions = {};
  if (c.projectIds?.length) out.projectIds = c.projectIds;
  if (c.assigneeIds?.length) out.assigneeIds = c.assigneeIds;
  if (c.priorities?.length) out.priorities = c.priorities;
  if (c.property && c.property.optionIds.length) out.property = c.property;
  return out;
}

export function draftToInput(d: RuleDraft, lk: Lookups): AutomationRuleInput {
  const trigger = cleanTrigger(d.trigger, d.scope);
  const conditions = d.scope === 'global' ? cleanConditions(d.conditions) : {};
  const name = d.name.trim() || defaultRuleName({ ...d, trigger, conditions }, lk);
  return {
    name,
    enabled: d.enabled,
    scope: d.scope,
    ...(d.scope === 'task' ? { taskId: d.taskId } : {}),
    trigger,
    conditions,
    actions: d.actions,
  };
}

/** 未填名稱時：用規則的句子當名稱（最多 60 字） */
export function defaultRuleName(
  d: Pick<RuleDraft, 'trigger' | 'conditions' | 'actions' | 'scope' | 'taskId'>,
  lk: Lookups,
) {
  const s = ruleSentence(d, lk, null).replace(/^當/, '');
  return s.length > 60 ? `${s.slice(0, 59)}…` : s;
}

/** 表單檢查：回傳第一個問題（中文），沒問題時 null */
export function validateDraft(d: RuleDraft): string | null {
  if (d.name.trim().length > 100) return '名稱最多 100 字';
  if (d.scope === 'task') {
    if (d.trigger.type === 'task_created') return '單一任務規則不能用「建立任務」觸發';
    if (d.trigger.taskId == null) return '請選擇要監看的任務';
  }
  if (d.trigger.type === 'due_soon') {
    const n = d.trigger.days;
    if (n == null || !Number.isInteger(n) || n < 0 || n > DUE_SOON_MAX_DAYS)
      return `到期前天數須為 0–${DUE_SOON_MAX_DAYS} 的整數（0 = 到期當天）`;
  }
  if (d.actions.length === 0) return '請至少加入一個動作';
  if (d.actions.length > 10) return '每條規則最多 10 個動作';
  for (const a of d.actions) {
    const def = actionDef(a.type);
    if (def.hasTarget && a.target === 'task' && a.taskId == null) return '請選擇動作要套用的任務';
    const msg = def.validate(a);
    if (msg) return msg;
  }
  return null;
}

// ── 快速規則（任務詳情一鍵建立）──────────────────────

/** 「當 [watched] 完成時，把本任務設為完成」 */
export function quickDoneRule(
  ownerTaskId: number,
  watched: { id: number; title: string },
  doneStatusId: number,
): AutomationRuleInput {
  const title = watched.title.length > 40 ? `${watched.title.slice(0, 39)}…` : watched.title;
  return {
    name: `「${title}」完成時，完成本任務`,
    scope: 'task',
    taskId: ownerTaskId,
    trigger: {
      type: 'status_changed',
      taskId: watched.id,
      fromStatusId: null,
      toStatusId: null,
      toCategory: 'done',
    },
    conditions: {},
    actions: [{ type: 'set_status', target: 'task', taskId: ownerTaskId, statusId: doneStatusId }],
  };
}

/** 第一個完成類狀態（依排序）；沒有時 null */
export function firstDoneStatusId(
  statuses: { id: number; category: string; sortOrder: number }[] | undefined,
) {
  const done = (statuses ?? [])
    .filter((s) => s.category === 'done')
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return done[0]?.id ?? null;
}

/**
 * 全域規則能否修改 / 停用 / 刪除：有 automations.manage_all 可管理全部；
 * 只有 automations.manage 時只能管理自己建立的（docs/permissions.md）。單一任務規則只看 tasks.edit（不經這裡）。
 */
export function canEditGlobalRule(
  rule: Pick<AutomationRule, 'createdBy'>,
  meId: number | null,
  caps: { manage: boolean; manageAll: boolean },
): boolean {
  if (!caps.manage) return false;
  return caps.manageAll || (meId != null && rule.createdBy === meId);
}

/** 規則提到的任務中有已刪除的（畫面提示規則可能不會動作） */
export function hasDeletedTask(r: AutomationRule): boolean {
  return Object.values(r.tasks).some((t) => t.deleted);
}

/** 任務是否最後一次由自動化更新（autoAt 等於 updatedAt） */
export function lastAutomation(task: {
  autoAt?: number | null;
  autoRuleName?: string | null;
  updatedAt: number;
}): string | null {
  return task.autoAt != null && task.autoAt === task.updatedAt ? (task.autoRuleName ?? '自動化規則') : null;
}
