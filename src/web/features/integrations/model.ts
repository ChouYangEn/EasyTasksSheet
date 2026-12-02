import {
  NOTIFY_EVENTS,
  type ChannelKind,
  type EmailMode,
  type EmailSettings,
  type EmailSettingsInput,
  type NotificationPrefs,
  type NotificationPrefsPatch,
  type NotifyEvent,
  type OutboxStatus,
  type SmtpSecurity,
} from '../../../shared/notifications.ts';

/*
 * 通知串聯的純函式（表單預設值、驗證、送出內容）。docs/design/notifications.md
 * 驗證規則與後端一致（server/app/notify.py、notify_send.py、features/notifications.py）；後端仍會再檢查一次。
 */

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** 空字串 = 合法（清除）；格式錯誤回傳訊息 */
export function validateEmailAddress(value: string): string | undefined {
  const v = value.trim();
  if (!v) return undefined;
  if (v.length > 254 || !EMAIL_RE.test(v)) return 'Email 格式不正確';
  return undefined;
}

export const normalizeEmail = (value: string): string | null => value.trim().toLowerCase() || null;

// ── 個人偏好 ────────────────────────────────────────────

export const EMAIL_MODE_OPTIONS: { value: EmailMode; label: string; hint: string }[] = [
  { value: 'instant', label: '即時', hint: '有變動時寄信；同一任務 2 分鐘內的多次變動合併成一封' },
  { value: 'digest', label: '每日摘要', hint: '每天固定時間寄一封，彙整累積的變動與到期任務' },
  { value: 'off', label: '關閉', hint: '不寄任何通知信' },
];

export type PrefsDraft = {
  email: string;
  emailMode: EmailMode;
  events: Record<NotifyEvent, boolean>;
  inboxEvents: Record<NotifyEvent, boolean>;
  digestHour: number;
};

export function prefsDraft(p: NotificationPrefs): PrefsDraft {
  return {
    email: p.email ?? '',
    emailMode: p.emailMode,
    events: { ...p.events },
    inboxEvents: { ...p.inboxEvents },
    digestHour: p.digestHour,
  };
}

/** 只送有變動的欄位 */
export function prefsPatch(draft: PrefsDraft, p: NotificationPrefs): NotificationPrefsPatch {
  const out: NotificationPrefsPatch = {};
  const email = normalizeEmail(draft.email);
  if (email !== (p.email ?? null)) out.email = email;
  if (draft.emailMode !== p.emailMode) out.emailMode = draft.emailMode;
  if (draft.digestHour !== p.digestHour) out.digestHour = draft.digestHour;
  const events: Partial<Record<NotifyEvent, boolean>> = {};
  const inbox: Partial<Record<NotifyEvent, boolean>> = {};
  for (const e of NOTIFY_EVENTS) {
    if (draft.events[e] !== p.events[e]) events[e] = draft.events[e];
    if (draft.inboxEvents[e] !== p.inboxEvents[e]) inbox[e] = draft.inboxEvents[e];
  }
  if (Object.keys(events).length) out.events = events;
  if (Object.keys(inbox).length) out.inboxEvents = inbox;
  return out;
}

/** Email 欄為什麼不能勾（null = 可以勾） */
export function emailUnavailableReason(
  p: Pick<NotificationPrefs, 'enabled' | 'emailConfigured'>,
  draft: Pick<PrefsDraft, 'email' | 'emailMode'>,
): string | null {
  if (!p.enabled) return '伺服器已關閉通知功能';
  if (!p.emailConfigured) return '管理員尚未設定寄信（SMTP），Email 暫時不能用';
  if (draft.emailMode === 'off') return 'Email 寄送方式是「關閉」';
  if (!draft.email.trim()) return '先在下方填寫你的 Email';
  return null;
}

export const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({
  value: h,
  label: `${String(h).padStart(2, '0')}:00`,
}));

// ── 寄信設定 ────────────────────────────────────────────

export type SmtpPreset = {
  key: string;
  label: string;
  host: string;
  port: number;
  security: SmtpSecurity;
  hint: string;
};

export const SMTP_PRESETS: SmtpPreset[] = [
  {
    key: 'gmail',
    label: 'Gmail',
    host: 'smtp.gmail.com',
    port: 587,
    security: 'starttls',
    hint: '建議新開一個專用 Gmail，開啟兩步驟驗證後產生 16 碼「應用程式密碼」填在密碼欄（不是 Google 帳號密碼）。',
  },
  {
    key: 'ntu',
    label: '臺大 NTU Mail',
    host: 'mail.ntu.edu.tw',
    port: 587,
    security: 'starttls',
    hint: '帳號為計中帳號、密碼為計中密碼（也是校內其他系統的密碼，風險較高）。也可用 smtps.ntu.edu.tw 的 465 埠（SSL）。',
  },
  {
    key: 'custom',
    label: '自訂',
    host: '',
    port: 587,
    security: 'starttls',
    hint: '其他 SMTP（Resend、Brevo、學校或公司的寄信主機）。',
  },
];

export const SECURITY_OPTIONS: { value: SmtpSecurity; label: string }[] = [
  { value: 'starttls', label: 'STARTTLS（通常是 587）' },
  { value: 'ssl', label: 'SSL / TLS（通常是 465）' },
  { value: 'none', label: '不加密（只限本機轉信或測試，不可填密碼）' },
];

export type EmailDraft = {
  host: string;
  port: string;
  security: SmtpSecurity;
  username: string;
  /** 空字串 = 不變（已有密碼時） */
  password: string;
  fromAddress: string;
  fromName: string;
  enabled: boolean;
};

export function emailDraft(s: EmailSettings): EmailDraft {
  if (!s.configured) {
    const g = SMTP_PRESETS[0]!;
    return {
      host: g.host,
      port: String(g.port),
      security: g.security,
      username: '',
      password: '',
      fromAddress: '',
      fromName: 'EasyTasks 通知',
      enabled: true,
    };
  }
  return {
    host: s.host,
    port: String(s.port),
    security: s.security,
    username: s.username,
    password: '',
    fromAddress: s.fromAddress,
    fromName: s.fromName,
    enabled: s.enabled,
  };
}

export function applyPreset(draft: EmailDraft, preset: SmtpPreset): EmailDraft {
  if (preset.key === 'custom') return draft;
  return { ...draft, host: preset.host, port: String(preset.port), security: preset.security };
}

export function presetOf(draft: Pick<EmailDraft, 'host'>): string {
  return (
    SMTP_PRESETS.find((p) => p.key !== 'custom' && p.host === draft.host.trim().toLowerCase())?.key ??
    'custom'
  );
}

export type EmailDraftErrors = Partial<
  Record<'host' | 'port' | 'fromAddress' | 'password' | 'security', string>
>;

export function validateEmailDraft(d: EmailDraft, hasPassword: boolean): EmailDraftErrors {
  const e: EmailDraftErrors = {};
  const host = d.host.trim();
  if (!host) e.host = '請填寫 SMTP 主機';
  else if (!/^[A-Za-z0-9.-]{1,253}$|^\[?[0-9A-Fa-f:.]+\]?$/.test(host)) e.host = '主機名稱格式不正確';
  const port = Number(d.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) e.port = '連接埠須為 1–65535';
  const from = d.fromAddress.trim() || (d.username.includes('@') ? d.username.trim() : '');
  if (!from) e.fromAddress = '請填寫寄件地址（用 Gmail 時就是那個 Gmail 帳號）';
  else if (validateEmailAddress(from)) e.fromAddress = '寄件地址格式不正確';
  const willHavePassword = d.password !== '' || hasPassword;
  if (d.security === 'none' && willHavePassword)
    e.security = '未加密的連線不可設定密碼，請改用 STARTTLS 或 SSL';
  if (d.username.trim() && !willHavePassword) e.password = '請填寫密碼（Gmail 為 16 碼應用程式密碼）';
  return e;
}

export function emailInput(d: EmailDraft): EmailSettingsInput {
  const out: EmailSettingsInput = {
    host: d.host.trim(),
    port: Number(d.port),
    security: d.security,
    username: d.username.trim(),
    fromAddress: d.fromAddress.trim(),
    fromName: d.fromName.trim(),
    enabled: d.enabled,
  };
  if (d.password !== '') out.password = d.password;
  return out;
}

// ── 頻道 ────────────────────────────────────────────────

export const CHANNEL_HOWTO: Record<ChannelKind, { placeholder: string; steps: string }> = {
  discord: {
    placeholder: 'https://discord.com/api/webhooks/…',
    steps: '頻道設定 → 整合 → Webhook → 新 Webhook → 複製 Webhook 網址。',
  },
  slack: {
    placeholder: 'https://hooks.slack.com/services/…',
    steps:
      '到 api.slack.com/apps 建立 App → Incoming Webhooks 開啟 → Add New Webhook to Workspace → 選頻道 → 複製網址。',
  },
  teams: {
    placeholder: 'https://….logic.azure.com/workflows/…',
    steps:
      '頻道「…」→ Workflows → 範本「Post to a channel when a webhook request is received」→ 完成後複製網址。舊的 Incoming Webhook connector 已停用。',
  },
  google_chat: {
    placeholder: 'https://chat.googleapis.com/v1/spaces/…',
    steps: '聊天室名稱 → 應用程式與整合 → 新增 Webhook → 複製網址（需要 Google Workspace 帳號）。',
  },
  webhook: {
    placeholder: 'https://n8n.example.org/webhook/…',
    steps:
      '系統以 POST 送出 JSON，並依 Standard Webhooks 加上 webhook-id、webhook-timestamp、webhook-signature（HMAC-SHA256）標頭。',
  },
};

export type ChannelDraft = { kind: ChannelKind; name: string; url: string; signingSecret: string };

export type ChannelDraftErrors = Partial<Record<'name' | 'url' | 'signingSecret', string>>;

const KIND_HOSTS: Partial<Record<ChannelKind, string[]>> = {
  discord: ['discord.com', 'discordapp.com', 'canary.discord.com', 'ptb.discord.com'],
  slack: ['hooks.slack.com'],
  google_chat: ['chat.googleapis.com'],
};

/** isNew：新增時網址必填；編輯時網址留空 = 不變 */
export function validateChannelDraft(
  d: ChannelDraft,
  isNew: boolean,
  allowPrivate = false,
): ChannelDraftErrors {
  const e: ChannelDraftErrors = {};
  if (!d.name.trim()) e.name = '請輸入名稱';
  else if (d.name.trim().length > 60) e.name = '名稱最多 60 字';
  const url = d.url.trim();
  if (url || isNew) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {
      e.url = '請貼上完整的 webhook 網址';
    }
    if (parsed) {
      const okScheme = parsed.protocol === 'https:' || (allowPrivate && parsed.protocol === 'http:');
      const hosts = KIND_HOSTS[d.kind];
      if (!okScheme) e.url = '只接受 https 網址';
      else if (parsed.username || parsed.password) e.url = '網址不可包含帳號密碼';
      else if (hosts && !hosts.includes(parsed.hostname.toLowerCase()))
        e.url = `這個種類的網址必須是 ${hosts[0]}`;
      else if (d.kind === 'discord' && !parsed.pathname.startsWith('/api/webhooks/'))
        e.url = 'Discord webhook 網址應以 https://discord.com/api/webhooks/ 開頭';
    }
  }
  const secret = d.signingSecret.trim();
  if (d.kind === 'webhook' && (secret || isNew) && secret.length < 16)
    e.signingSecret = '簽章密鑰至少 16 個字元（可按「隨機產生」）';
  return e;
}

/** whsec_ + 24 bytes base64（Standard Webhooks 的密鑰格式） */
export function generateSigningSecret(random: (n: number) => Uint8Array = defaultRandom): string {
  const bytes = random(24);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `whsec_${btoa(bin)}`;
}

function defaultRandom(n: number): Uint8Array {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  return a;
}

// ── 發送紀錄 ────────────────────────────────────────────

export const OUTBOX_STATUS_LABELS: Record<
  OutboxStatus,
  { label: string; tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }
> = {
  pending: { label: '等待寄送', tone: 'accent' },
  sending: { label: '寄送中', tone: 'accent' },
  sent: { label: '已寄出', tone: 'success' },
  failed: { label: '失敗', tone: 'danger' },
  skipped: { label: '略過', tone: 'neutral' },
  digest: { label: '併入每日摘要', tone: 'warning' },
};

export const OUTBOX_EVENT_LABELS: Record<string, string> = {
  assigned: '被指派',
  mentioned: '被提及',
  commented: '新留言',
  completed: '完成',
  due: '到期摘要',
  rule: '自動化',
  test: '測試',
};
