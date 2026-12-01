// 通知串聯（docs/design/notifications.md）。後端：server/app/notify*.py、server/app/features/notifications.py
// （/api/notifications 個人偏好、/api/admin/integrations 寄信與頻道設定，需 integrations.manage）。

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
  due: '每日摘要列出今天到期與已逾期的任務',
};

export const EMAIL_MODES = ['instant', 'digest', 'off'] as const;
export type EmailMode = (typeof EMAIL_MODES)[number];

export type NotificationPrefs = {
  email: string | null;
  emailMode: EmailMode;
  events: Record<NotifyEvent, boolean>;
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
  digestHour: number;
}>;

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
