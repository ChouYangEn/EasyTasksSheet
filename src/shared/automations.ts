// 自動化規則（docs/design/automations.md）。後端：server/app/automations.py（引擎）、
// server/app/features/automations.py（/api/automations、/api/tasks/:id/automations）。

/** 日期觸發：每天固定時間由排程掃描（server/app/automation_schedule.py；docs/design/automations.md §13） */
export const SCHEDULED_TRIGGER_TYPES = ['due_soon', 'overdue', 'start_reached'] as const;
export const TRIGGER_TYPES = [
  'status_changed',
  'assignee_changed',
  'task_created',
  ...SCHEDULED_TRIGGER_TYPES,
] as const;
export type TriggerType = (typeof TRIGGER_TYPES)[number];
export type ScheduledTriggerType = (typeof SCHEDULED_TRIGGER_TYPES)[number];
/** 「到期前 N 天」的 N 上限（與後端 DUE_SOON_MAX_DAYS 一致） */
export const DUE_SOON_MAX_DAYS = 60;

export type StatusCategory = 'todo' | 'doing' | 'done';
export type AutomationScope = 'global' | 'task';

/** 觸發設定（type 之外的欄位依類型而定；單一任務規則帶 taskId = 監看的任務） */
export type AutomationTrigger = {
  type: TriggerType;
  taskId?: number | null;
  /** status_changed：從哪個狀態（null = 任何） */
  fromStatusId?: number | null;
  /** status_changed：變成哪個狀態（null = 任何） */
  toStatusId?: number | null;
  /** status_changed：變成某類別（與 toStatusId 擇一） */
  toCategory?: StatusCategory | null;
  /** assignee_changed：指派給誰（null = 任何人） */
  assigneeId?: number | null;
  /** due_soon：到期前幾天（0 = 到期當天） */
  days?: number;
};

/** 條件（全部都要符合；未設定的不限制）。assigneeIds 內的 null = 未指派 */
export type AutomationConditions = {
  projectIds?: number[];
  assigneeIds?: (number | null)[];
  priorities?: string[];
  property?: { propertyId: number; optionIds: string[] };
};

/** 動作：type 決定其餘欄位（見 src/web/features/automations/actions.ts 的註冊表） */
export type AutomationAction = {
  type: string;
  /** trigger = 觸發事件的任務；task = 指定任務（taskId） */
  target?: 'trigger' | 'task';
  taskId?: number;
  [key: string]: unknown;
};

export type RuleTaskRef = { id: number; title: string | null; statusId: number | null; deleted: boolean };

export type RunStatus = 'success' | 'failed' | 'skipped';

export type AutomationRule = {
  id: number;
  name: string;
  enabled: boolean;
  scope: AutomationScope;
  /** 單一任務規則所屬的任務 */
  taskId: number | null;
  trigger: AutomationTrigger;
  conditions: AutomationConditions;
  actions: AutomationAction[];
  createdBy: number | null;
  updatedBy: number | null;
  createdAt: number;
  updatedAt: number;
  lastRunAt: number | null;
  lastRunStatus: RunStatus | null;
  /** 規則提到的任務（所屬、監看、動作目標）：鍵為任務 id 字串 */
  tasks: Record<string, RuleTaskRef>;
};

export type AutomationRuleInput = {
  name?: string;
  enabled?: boolean;
  scope: AutomationScope;
  taskId?: number | null;
  trigger: AutomationTrigger;
  conditions?: AutomationConditions;
  actions: AutomationAction[];
};

export type AutomationRuleUpdate = Partial<Omit<AutomationRuleInput, 'scope' | 'taskId'>>;

export type AutomationRun = {
  id: number;
  ruleId: number;
  /** 只在 /api/automations/runs（全部規則）提供 */
  ruleName?: string;
  ts: number;
  status: RunStatus;
  taskId: number | null;
  taskTitle: string | null;
  /** 觸發事件的描述，例如「『B』的狀態：進行中 → 完成」 */
  event: string;
  /** 結果或失敗原因 */
  message: string;
  /** 連鎖深度：0 = 使用者的操作直接觸發 */
  depth: number;
  actorId: number | null;
};

/** GET /api/automations/schedule：日期觸發的每日排程 */
export type AutomationSchedule = {
  /** 背景排程是否啟用（AUTOMATION_SCHEDULE_ENABLED） */
  enabled: boolean;
  /** 每天掃描的時間（HH:MM，站台時區） */
  time: string;
  timeZone: string;
  lastScanAt: number | null;
  lastScan: AutomationScanResult | null;
  /** 僅 E2E：「立即檢查」可指定假的現在時間 */
  testClock: boolean;
};

/** POST /api/automations/scan 的結果 */
export type AutomationScanResult = {
  /** 掃描依據的「今天」（站台時區 YYYY-MM-DD） */
  day: string;
  /** 觸發了幾次（規則 × 任務） */
  fired: number;
  success: number;
  failed: number;
  skipped: number;
};

export type TaskAutomations = {
  /** 屬於本任務的規則 */
  rules: AutomationRule[];
  /** 其他任務的規則中，監看或會改到本任務的 */
  related: AutomationRule[];
};
