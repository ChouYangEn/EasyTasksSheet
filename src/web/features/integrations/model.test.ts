import { describe, expect, it } from 'vitest';
import type { EmailSettings, NotificationPrefs } from '../../../shared/notifications.ts';
import { ACTION_BY_TYPE, describeTargets, type Lookups } from '../automations/actions.ts';
import {
  applyPreset,
  emailDraft,
  emailInput,
  generateSigningSecret,
  normalizeEmail,
  prefsDraft,
  prefsPatch,
  presetOf,
  SMTP_PRESETS,
  validateChannelDraft,
  validateEmailAddress,
  validateEmailDraft,
} from './model.ts';

const prefs: NotificationPrefs = {
  email: 'ming@lab.example',
  emailMode: 'instant',
  events: { assigned: true, mentioned: true, commented: true, completed: false, due: true },
  digestHour: 9,
  emailConfigured: true,
  enabled: true,
};

describe('個人通知偏好', () => {
  it('email 驗證與正規化', () => {
    expect(validateEmailAddress('')).toBeUndefined();
    expect(validateEmailAddress(' a@b.tw ')).toBeUndefined();
    expect(validateEmailAddress('nope')).toBe('Email 格式不正確');
    expect(validateEmailAddress('a@b')).toBe('Email 格式不正確');
    expect(normalizeEmail('  Ming@Lab.Example ')).toBe('ming@lab.example');
    expect(normalizeEmail('   ')).toBeNull();
  });

  it('沒有變動時不送任何欄位', () => {
    expect(prefsPatch(prefsDraft(prefs), prefs)).toEqual({});
  });

  it('只送有變動的欄位與事件', () => {
    const d = prefsDraft(prefs);
    d.email = ' Ming@Lab.Example ';
    d.emailMode = 'digest';
    d.events = { ...d.events, completed: true };
    d.digestHour = 8;
    expect(prefsPatch(d, prefs)).toEqual({ emailMode: 'digest', events: { completed: true }, digestHour: 8 });
    d.email = '';
    expect(prefsPatch(d, prefs).email).toBeNull();
  });
});

describe('寄信設定表單', () => {
  const unconfigured: EmailSettings = { configured: false };

  it('沒設定過時預設 Gmail（587 STARTTLS）', () => {
    const d = emailDraft(unconfigured);
    expect(d).toMatchObject({
      host: 'smtp.gmail.com',
      port: '587',
      security: 'starttls',
      fromName: 'EasyTasks 通知',
    });
    expect(presetOf(d)).toBe('gmail');
  });

  it('預設值按鈕換主機與埠；自訂不改', () => {
    const d = emailDraft(unconfigured);
    const ntu = applyPreset(
      d,
      SMTP_PRESETS.find((p) => p.key === 'ntu')!,
    );
    expect(ntu).toMatchObject({ host: 'mail.ntu.edu.tw', port: '587', security: 'starttls' });
    expect(presetOf(ntu)).toBe('ntu');
    expect(
      applyPreset(
        ntu,
        SMTP_PRESETS.find((p) => p.key === 'custom')!,
      ),
    ).toBe(ntu);
    expect(presetOf({ host: 'smtp.example.com' })).toBe('custom');
  });

  it('驗證：寄件地址、密碼、未加密不可帶密碼、主機與埠', () => {
    const base = { ...emailDraft(unconfigured), username: 'lab@gmail.com', password: 'abcd efgh ijkl mnop' };
    expect(validateEmailDraft(base, false)).toEqual({});
    expect(validateEmailDraft({ ...base, password: '' }, false).password).toMatch('應用程式密碼');
    expect(validateEmailDraft({ ...base, password: '' }, true)).toEqual({});
    expect(validateEmailDraft({ ...base, username: 'lab', fromAddress: '' }, false).fromAddress).toMatch(
      '寄件地址',
    );
    expect(validateEmailDraft({ ...base, security: 'none' }, false).security).toMatch('未加密');
    expect(validateEmailDraft({ ...base, host: '', port: '70000' }, false)).toMatchObject({
      host: '請填寫 SMTP 主機',
      port: '連接埠須為 1–65535',
    });
    // 本機轉信：不加密、不登入
    expect(
      validateEmailDraft(
        {
          ...base,
          host: '127.0.0.1',
          port: '2525',
          security: 'none',
          username: '',
          password: '',
          fromAddress: 'a@b.tw',
        },
        false,
      ),
    ).toEqual({});
  });

  it('送出時密碼留空 = 不送（沿用）', () => {
    const d = { ...emailDraft(unconfigured), username: ' lab@gmail.com ', fromAddress: '' };
    expect(emailInput(d)).not.toHaveProperty('password');
    expect(emailInput({ ...d, password: 'x' }).password).toBe('x');
    expect(emailInput(d).username).toBe('lab@gmail.com');
    expect(emailInput(d).port).toBe(587);
  });
});

describe('頻道表單', () => {
  const v = (
    kind: Parameters<typeof validateChannelDraft>[0]['kind'],
    url: string,
    secret = '',
    isNew = true,
  ) => validateChannelDraft({ kind, name: '頻道', url, signingSecret: secret }, isNew);

  it('各平台的網址限制', () => {
    expect(v('discord', 'https://discord.com/api/webhooks/1/x')).toEqual({});
    expect(v('discord', 'https://discord.com/channels/1').url).toMatch('/api/webhooks/');
    expect(v('discord', 'https://evil.example/api/webhooks/1').url).toMatch('discord.com');
    expect(v('slack', 'https://hooks.slack.com/services/T/B/x')).toEqual({});
    expect(v('slack', 'https://hooks.slack.com.evil.tw/x').url).toMatch('hooks.slack.com');
    expect(v('google_chat', 'https://chat.googleapis.com/v1/spaces/x')).toEqual({});
    expect(v('teams', 'https://prod.logic.azure.com/workflows/x')).toEqual({});
    expect(v('teams', 'http://prod.logic.azure.com/workflows/x').url).toBe('只接受 https 網址');
    expect(v('teams', 'not a url').url).toMatch('完整');
    expect(v('teams', 'https://u:p@prod.logic.azure.com/x').url).toMatch('帳號密碼');
  });

  it('通用 webhook 需要簽章密鑰；編輯時留空 = 不變', () => {
    expect(v('webhook', 'https://hooks.example.org/x').signingSecret).toMatch('16');
    expect(v('webhook', 'https://hooks.example.org/x', 'x'.repeat(16))).toEqual({});
    expect(v('webhook', '', '', false)).toEqual({});
    expect(validateChannelDraft({ kind: 'webhook', name: '', url: '', signingSecret: '' }, false).name).toBe(
      '請輸入名稱',
    );
  });

  it('允許內網時接受 http', () => {
    expect(
      validateChannelDraft(
        { kind: 'webhook', name: 'n', url: 'http://127.0.0.1:9/h', signingSecret: 'x'.repeat(16) },
        true,
        true,
      ),
    ).toEqual({});
  });

  it('隨機簽章密鑰為 whsec_ + base64(24 bytes)', () => {
    const s = generateSigningSecret((n) => new Uint8Array(n).fill(107));
    expect(s).toBe(`whsec_${btoa('k'.repeat(24))}`);
    expect(generateSigningSecret()).toMatch(/^whsec_[A-Za-z0-9+/]{32}$/);
  });
});

describe('自動化的通知動作', () => {
  const lk = {
    userName: (id: number | null | undefined) => (id === 7 ? '小明' : `成員 #${id}`),
    channelName: (id: number | null | undefined) => (id === 3 ? '實驗室 Discord' : '（未選頻道）'),
  } as unknown as Lookups;

  it('通知成員：描述與檢查', () => {
    const def = ACTION_BY_TYPE.get('notify_users')!;
    expect(def.hasTarget).toBe(false);
    expect(def.defaults({ doneStatusId: null })).toEqual({ to: ['assignee'], message: '' });
    const a = { type: 'notify_users', to: ['assignee', 'role:manager', 'user:7'] };
    expect(def.describe(a, '', lk)).toBe('寄 Email 通知負責人、所有管理者、小明');
    expect(def.validate({ type: 'notify_users', to: [] })).toMatch('收件對象');
    expect(def.validate({ ...a, message: 'x'.repeat(501) })).toMatch('500');
    expect(def.validate(a)).toBeNull();
    expect(describeTargets([], lk)).toBe('（未選收件對象）');
  });

  it('貼到頻道：描述與檢查', () => {
    const def = ACTION_BY_TYPE.get('post_to_channel')!;
    expect(def.hasTarget).toBe(false);
    expect(def.describe({ type: 'post_to_channel', channelId: 3 }, '', lk)).toBe(
      '貼到頻道「實驗室 Discord」',
    );
    expect(def.validate({ type: 'post_to_channel', channelId: null })).toMatch('請選擇頻道');
    expect(def.validate({ type: 'post_to_channel', channelId: 3 })).toBeNull();
  });
});
