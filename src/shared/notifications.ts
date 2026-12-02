// 通知（docs/design/notifications.md）。後端：server/app/notify*.py、server/app/features/notifications.py
// （/api/notifications 個人偏好、/api/admin/integrations 寄信與頻道設定，需 integrations.manage）、
// server/app/features/inbox.py（/api/inbox 站內通知中心，只讀寫自己的）。

export const NOTIFY_EVENTS = ['assigned', 'mentioned', 'commented', 'completed', 'due'] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

/** 與後端 notify.EVENT_DEFAULTS 一致 */
export const NOTIFY_EVENT_DEFAULTS: Record<NotifyEvent, boolean> = {
  assigned: true,
  mentioned: true,
  commented: true,
  completed: false,
  due: true,
};

export const NOTIFY_EVENT_LABELS: Record<NotifyEvent, string> = {
  assigned: '有人把任務指派給我',
  mentioned: '有人在留言中 @ 我',
  commented: '我建立、負責或參與討論的任務有新留言',
  completed: '我建立或負責的任務被改成完成',
  due: '我負責的任務今天到期或已逾期（每天提醒一次）',
};

/** 投遞管道：站內通知中心（不需任何帳號）與 Email（需管理員設定寄信） */
export const DELIVERY_CHANNELS = ['inbox', 'email'] as const;
export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];
export const DELIVERY_CHANNEL_LABELS: Record<DeliveryChannel, string> = {
  inbox: '站內通知',
  email: 'Email',
};

export const EMAIL_MODES = ['instant', 'digest', 'off'] as const;
export type EmailMode = (typeof EMAIL_MODES)[number];

export type NotificationPrefs = {
  email: string | null;
  emailMode: EmailMode;
  /** Email 的逐項開關 */
  events: Record<NotifyEvent, boolean>;
  /** 站內通知的逐項開關 */
  inboxEvents: Record<NotifyEvent, boolean>;
  /** 每日提醒 / 摘要時間（台北時間 0–23） */
  digestHour: number;
  /** 管理員是否已設定寄信 */
  emailConfigured: boolean;
  /** NOTIFY_ENABLED */
  enabled: boolean;
};

export type NotificationPrefsPatch = Partial<{
  email: string | null;
  emailMode: EmailMode;
  events: Partial<Record<NotifyEvent, boolean>>;
  inboxEvents: Partial<Record<NotifyEvent, boolean>>;
  digestHour: number;
}>;

// ── 站內通知中心（/api/inbox）──

/** 站內通知的事件：內建五種＋自動化規則的「通知成員」 */
export type InboxEvent = NotifyEvent | 'rule';

export type InboxItem = {
  id: number;
  event: InboxEvent | (string & {});
  taskId: number | null;
  /** 任務目前的標題 */
  taskTitle: string;
  actorId: number | null;
  actorName: string | null;
  /** 一句話：誰做了什麼（例：「小明 把這個任務指派給你」） */
  line: string;
  /** 留言摘錄（前 200 字） */
  excerpt: string | null;
  /** 合併的則數（同一任務未讀的「新留言」會合併） */
  count: number;
  createdAt: number;
  readAt: number | null;
};

export type InboxSummary = { unread: number; latestId: number };
export type InboxPage = InboxSummary & { items: InboxItem[]; hasMore: boolean };
export type InboxReadInput = { ids: number[] } | { taskId: number } | { all: true };

export const CHANNEL_KINDS = ['discord', 'slack', 'teams', 'google_chat', 'webhook'] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

export const CHANNEL_KIND_LABELS: Record<ChannelKind, string> = {
  discord: 'Discord',
  slack: 'Slack',
  teams: 'Microsoft Teams（Workflows）',
  google_chat: 'Google Chat',
  webhook: '通用 JSON webhook',
};

/** 頻道名稱清單（/api/notifications/channels，全員可讀；給自動化規則用） */
export type ChannelName = { id: number; kind: ChannelKind; name: string; enabled: boolean };

export type SmtpSecurity = 'starttls' | 'ssl' | 'none';

export type EmailSettings =
  | { configured: false }
  | {
      configured: true;
      id: number;
      enabled: boolean;
      host: string;
      port: number;
      security: SmtpSecurity;
      username: string;
      fromAddress: string;
      fromName: string;
      hasPassword: boolean;
      secretHint: string | null;
      /** 密碼解不開（還原到新機器）：需要重新輸入 */
      needsSecret: boolean;
      paused: boolean;
      pausedUntil: number | null;
      lastOkAt: number | null;
      lastError: string | null;
      lastErrorAt: number | null;
      updatedAt: number;
    };

export type EmailSettingsInput = {
  host: string;
  port: number;
  security: SmtpSecurity;
  username: string;
  /** 不送 = 沿用；空字串 = 清除 */
  password?: string;
  fromAddress: string;
  fromName: string;
  enabled: boolean;
};

export type Channel = {
  id: number;
  kind: ChannelKind;
  name: string;
  enabled: boolean;
  urlHint: string | null;
  hasSigningSecret: boolean;
  needsSecret: boolean;
  paused: boolean;
  pausedUntil: number | null;
  failCount: number;
  lastOkAt: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
  usedByRules: number;
  createdAt: number;
  updatedAt: number;
};

export type ChannelInput = {
  kind: ChannelKind;
  name: string;
  url: string;
  signingSecret?: string;
  enabled?: boolean;
};

export type ChannelPatch = Partial<{ name: string; url: string; signingSecret: string; enabled: boolean }>;

export type Integrations = {
  enabled: boolean;
  allowPrivate: boolean;
  publicBase: string | null;
  email: EmailSettings;
  channels: Channel[];
  settings: { includeCommentBody: boolean };
  usage: {
    sentToday: number;
    dailyCap: number;
    capReached: boolean;
    pending: number;
    digest: number;
    failed: number;
    membersWithEmail: number;
  };
};

export type OutboxStatus = 'pending' | 'sending' | 'sent' | 'failed' | 'skipped' | 'digest';

export type OutboxEntry = {
  id: number;
  createdAt: number;
  event: string;
  taskId: number | null;
  title: string;
  line: string;
  actorName: string | null;
  target: string;
  targetKind: string;
  status: OutboxStatus;
  attempts: number;
  nextAttemptAt: number;
  notBefore: number;
  lastError: string | null;
  sentAt: number | null;
};

export type TestResult = { ok: boolean; error: string | null; to?: string };

/** 「通知成員」動作的收件對象代碼（後端 notify_actions.py） */
export const NOTIFY_TARGET_TOKENS = ['assignee', 'creator', 'participants', 'mentioned'] as const;
export const NOTIFY_TARGET_LABELS: Record<string, string> = {
  assignee: '負責人',
  creator: '建立者',
  participants: '討論區參與者',
  mentioned: '討論區被提及的人',
  'role:root': '所有超級管理員',
  'role:manager': '所有管理者',
  'role:user': '所有成員（一般角色）',
};
