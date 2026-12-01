import { useState, type FormEvent } from 'react';
import {
  CHANNEL_KINDS,
  CHANNEL_KIND_LABELS,
  type Channel,
  type ChannelKind,
  type EmailSettings,
  type Integrations,
  type OutboxStatus,
} from '../../../shared/notifications.ts';
import { ApiError, errorMessage } from '../../lib/api.ts';
import { useCurrentUser } from '../../lib/auth.ts';
import { formatDateTime } from '../../lib/format.ts';
import { useCan } from '../../lib/permissions.ts';
import { notifySuccess } from '../../lib/toast.ts';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Menu,
  Select,
  Skeleton,
  type MenuItem,
} from '../../ui/index.ts';
import { NoPermission } from '../admin/AdminUsersPage.tsx';
import {
  useCreateChannel,
  useDeleteChannel,
  useIntegrations,
  useOutbox,
  useRetryOutbox,
  useSaveEmail,
  useSaveNotifySettings,
  useTestChannel,
  useTestEmail,
  useUpdateChannel,
} from './api.ts';
import {
  applyPreset,
  CHANNEL_HOWTO,
  emailDraft,
  emailInput,
  generateSigningSecret,
  OUTBOX_EVENT_LABELS,
  OUTBOX_STATUS_LABELS,
  presetOf,
  SECURITY_OPTIONS,
  SMTP_PRESETS,
  validateChannelDraft,
  validateEmailDraft,
  type ChannelDraft,
  type EmailDraft,
} from './model.ts';
import './integrations.css';

const fieldOf = (err: unknown) =>
  (err instanceof ApiError && (err.details as { field?: string } | undefined)?.field) || '';

/** 通知與串聯（/admin/integrations，需 integrations.manage，預設只有超級管理員）。docs/design/notifications.md */
export function IntegrationsPage() {
  const me = useCurrentUser();
  const allowed = useCan('integrations.manage');
  const query = useIntegrations(allowed);
  if (!me) return null;
  if (!allowed || (query.error instanceof ApiError && query.error.status === 403))
    return <NoPermission description="此頁面僅限超級管理員使用" />;
  return (
    <div className="itg-page">
      <p className="itg-intro">
        設定寄信帳號與聊天頻道後，成員被指派任務、被 @ 提及、相關任務有新留言時會收到
        Email；自動化規則也可以「通知成員」或「貼到頻道」。
      </p>
      {query.isPending ? (
        <Skeleton height={320} />
      ) : query.isError || !query.data ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <IntegrationsView data={query.data} />
      )}
    </div>
  );
}

function IntegrationsView({ data }: { data: Integrations }) {
  const u = data.usage;
  return (
    <>
      {!data.enabled && (
        <Alert tone="warning">
          伺服器的通知總開關已關閉（NOTIFY_ENABLED=false）：可以設定，但不會產生或寄出任何通知。
        </Alert>
      )}
      {u.capReached && (
        <Alert tone="warning">
          今天已寄出 {u.sentToday} 封，達到全站上限 {u.dailyCap}{' '}
          封（NOTIFY_DAILY_CAP）。之後的通知會併入明天的每日摘要。
        </Alert>
      )}
      <div className="itg-usage" aria-label="今日用量">
        <Stat label="今天已寄出" value={`${u.sentToday} / ${u.dailyCap}`} />
        <Stat label="等待寄送" value={u.pending} />
        <Stat label="等每日摘要" value={u.digest} />
        <Stat label="已填 Email 的成員" value={u.membersWithEmail} />
      </div>
      <EmailSection key={data.email.configured ? data.email.updatedAt : 0} email={data.email} />
      <ContentSection includeCommentBody={data.settings.includeCommentBody} />
      <ChannelsSection channels={data.channels} allowPrivate={data.allowPrivate} />
      <OutboxSection />
    </>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="itg-stat">
      <span className="itg-stat-label">{label}</span>
      <span className="itg-stat-value">{value}</span>
    </div>
  );
}

function StatusLine({
  enabled,
  paused,
  needsSecret,
  lastOkAt,
  lastError,
  lastErrorAt,
}: {
  enabled: boolean;
  paused: boolean;
  needsSecret: boolean;
  lastOkAt: number | null;
  lastError: string | null;
  lastErrorAt: number | null;
}) {
  return (
    <div className="itg-status">
      {!enabled ? (
        <Badge tone="neutral">已停用</Badge>
      ) : needsSecret ? (
        <Badge tone="danger">需要重新輸入</Badge>
      ) : paused ? (
        <Badge tone="danger">已暫停</Badge>
      ) : (
        <Badge tone="success">啟用中</Badge>
      )}
      {lastOkAt != null && <span>最後成功：{formatDateTime(lastOkAt)}</span>}
      {lastError && lastErrorAt != null && (lastOkAt == null || lastErrorAt > lastOkAt) && (
        <span className="itg-channel-error">
          最後錯誤（{formatDateTime(lastErrorAt)}）：{lastError}
        </span>
      )}
    </div>
  );
}

// ── 寄信設定 ────────────────────────────────────────────

function EmailSection({ email }: { email: EmailSettings }) {
  const [draft, setDraft] = useState<EmailDraft>(() => emailDraft(email));
  const save = useSaveEmail();
  const test = useTestEmail();
  const [testTo, setTestTo] = useState('');
  const hasPassword = email.configured && email.hasPassword && !email.needsSecret;
  const errors = validateEmailDraft(draft, hasPassword);
  // 按過儲存才顯示前端檢查的錯誤（剛打開的空白表單不要整片紅字）
  const [tried, setTried] = useState(false);
  const serverField = save.isError ? fieldOf(save.error) : '';
  const serverMsg = save.isError ? errorMessage(save.error) : undefined;
  const err = (f: keyof typeof errors) =>
    (tried ? errors[f] : undefined) ?? (serverField === f ? serverMsg : undefined);
  const preset = SMTP_PRESETS.find((p) => p.key === presetOf(draft)) ?? SMTP_PRESETS[2]!;
  const set = (next: Partial<EmailDraft>) => {
    setDraft((d) => ({ ...d, ...next }));
    if (save.isError) save.reset();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (Object.keys(errors).length) return;
    save.mutate(emailInput(draft), {
      onSuccess: () => {
        setDraft((d) => ({ ...d, password: '' }));
        notifySuccess('寄信設定已儲存');
      },
    });
  };

  return (
    <section className="itg-section" aria-labelledby="itg-email-title">
      <div className="itg-head">
        <div>
          <h2 id="itg-email-title">寄信設定（SMTP）</h2>
          <p>一組全站共用的寄信帳號。每封信只寄給一位成員，成員的 Email 不會互相看到。</p>
        </div>
      </div>
      <div className="itg-card">
        <form className="itg-form" onSubmit={submit} noValidate aria-label="寄信設定">
          {email.configured && (
            <StatusLine
              enabled={email.enabled}
              paused={email.paused}
              needsSecret={email.needsSecret}
              lastOkAt={email.lastOkAt}
              lastError={email.lastError}
              lastErrorAt={email.lastErrorAt}
            />
          )}
          {email.configured && email.needsSecret && (
            <Alert tone="danger">密碼無法解密（通常是資料庫還原到另一台機器）。請重新輸入密碼並儲存。</Alert>
          )}
          {save.isError && !['host', 'port', 'fromAddress', 'password', 'security'].includes(serverField) && (
            <Alert tone="danger">{serverMsg}</Alert>
          )}
          <div className="itg-presets" role="group" aria-label="常用設定">
            {SMTP_PRESETS.map((p) => (
              <Button
                key={p.key}
                type="button"
                size="sm"
                variant={preset.key === p.key ? 'primary' : 'secondary'}
                onClick={() => set(applyPreset(draft, p))}
              >
                {p.label}
              </Button>
            ))}
          </div>
          <p className="itg-hint">{preset.hint}</p>
          <div className="itg-grid">
            <Field label="SMTP 主機" error={err('host')}>
              <Input value={draft.host} onChange={(e) => set({ host: e.target.value })} spellCheck={false} />
            </Field>
            <Field label="連接埠" error={err('port')}>
              <Input inputMode="numeric" value={draft.port} onChange={(e) => set({ port: e.target.value })} />
            </Field>
            <Field label="加密方式" error={err('security')}>
              <Select
                aria-label="加密方式"
                value={draft.security}
                options={SECURITY_OPTIONS}
                onChange={(v) => set({ security: v })}
              />
            </Field>
          </div>
          <div className="itg-grid-2">
            <Field label="帳號" hint="Gmail 填完整的 Gmail 地址；不需登入的轉信主機留空">
              <Input
                value={draft.username}
                onChange={(e) => set({ username: e.target.value })}
                autoComplete="off"
                spellCheck={false}
              />
            </Field>
            <Field
              label="密碼"
              hint={
                hasPassword
                  ? `已設定（${email.configured ? email.secretHint : ''}）；留空 = 不變`
                  : 'Gmail 請填 16 碼應用程式密碼'
              }
              error={err('password')}
            >
              <Input
                type="password"
                value={draft.password}
                onChange={(e) => set({ password: e.target.value })}
                autoComplete="new-password"
                placeholder={hasPassword ? '••••••••' : ''}
              />
            </Field>
            <Field label="寄件地址" hint="用 Gmail 時會是那個 Gmail 帳號本身" error={err('fromAddress')}>
              <Input
                type="email"
                value={draft.fromAddress}
                onChange={(e) => set({ fromAddress: e.target.value })}
                placeholder={draft.username.includes('@') ? draft.username : 'lab.notify@gmail.com'}
                spellCheck={false}
              />
            </Field>
            <Field label="寄件人名稱">
              <Input value={draft.fromName} onChange={(e) => set({ fromName: e.target.value })} />
            </Field>
          </div>
          <Checkbox
            label="啟用寄信（停用時不產生新的 Email 通知）"
            checked={draft.enabled}
            onChange={(e) => set({ enabled: e.target.checked })}
          />
          <div className="itg-actions">
            <Button type="submit" variant="primary" loading={save.isPending}>
              儲存寄信設定
            </Button>
          </div>
        </form>
        {email.configured && (
          <div className="itg-form itg-test-block">
            <div className="itg-test">
              <Field label="寄測試信到">
                <Input
                  type="email"
                  value={testTo}
                  onChange={(e) => setTestTo(e.target.value)}
                  placeholder="name@ntu.edu.tw"
                />
              </Field>
              <Button
                type="button"
                variant="secondary"
                icon="bell"
                loading={test.isPending}
                onClick={() =>
                  test.mutate(testTo.trim(), {
                    onSuccess: (r) => r.ok && notifySuccess(`測試信已寄到 ${r.to}`),
                  })
                }
              >
                寄測試信
              </Button>
            </div>
            <p className="itg-hint">留空 = 寄到你自己在個人設定填的 Email。</p>
            {test.data && !test.data.ok && <Alert tone="danger">寄送失敗：{test.data.error}</Alert>}
            {test.data?.ok && (
              <Alert tone="success">已寄出測試信到 {test.data.to}，請到收件匣（或垃圾郵件匣）確認。</Alert>
            )}
            {test.isError && <Alert tone="danger">{errorMessage(test.error)}</Alert>}
          </div>
        )}
      </div>
    </section>
  );
}

function ContentSection({ includeCommentBody }: { includeCommentBody: boolean }) {
  const save = useSaveNotifySettings();
  return (
    <section className="itg-section" aria-labelledby="itg-content-title">
      <div className="itg-head">
        <div>
          <h2 id="itg-content-title">通知內容</h2>
          <p>
            通知會經過 Google、Discord 等校外服務。預設只寫任務標題、誰做了什麼與狀態變化，不含描述與附件。
            信裡的連結只有校內網路打得開，所以內容本身會寫清楚改了什麼。
          </p>
        </div>
      </div>
      <div className="itg-card">
        <Checkbox
          label="附上留言內文（前 200 字）"
          checked={includeCommentBody}
          disabled={save.isPending}
          onChange={(e) => save.mutate({ includeCommentBody: e.target.checked })}
        />
      </div>
    </section>
  );
}

// ── 頻道 ────────────────────────────────────────────────

type ChannelDialogState =
  { mode: 'create' } | { mode: 'edit'; channel: Channel } | { mode: 'delete'; channel: Channel } | null;

function ChannelsSection({ channels, allowPrivate }: { channels: Channel[]; allowPrivate: boolean }) {
  const [dialog, setDialog] = useState<ChannelDialogState>(null);
  const update = useUpdateChannel();
  const test = useTestChannel();
  const [testing, setTesting] = useState<number | null>(null);
  const [testResult, setTestResult] = useState<{ id: number; ok: boolean; error: string | null } | null>(
    null,
  );

  const runTest = (c: Channel) => {
    setTesting(c.id);
    setTestResult(null);
    test.mutate(c.id, {
      onSuccess: (r) => setTestResult({ id: c.id, ok: r.ok, error: r.error }),
      onError: (e) => setTestResult({ id: c.id, ok: false, error: errorMessage(e) }),
      onSettled: () => setTesting(null),
    });
  };

  const menu = (c: Channel): MenuItem[] => [
    { key: 'edit', label: '編輯…', onSelect: () => setDialog({ mode: 'edit', channel: c }) },
    {
      key: 'toggle',
      label: c.enabled ? '停用' : '重新啟用',
      onSelect: () => update.mutate({ id: c.id, enabled: !c.enabled }),
    },
    { key: 'sep', separator: true },
    {
      key: 'delete',
      label: '刪除…',
      danger: true,
      onSelect: () => setDialog({ mode: 'delete', channel: c }),
    },
  ];

  return (
    <section className="itg-section" aria-labelledby="itg-channels-title">
      <div className="itg-head">
        <div>
          <h2 id="itg-channels-title">聊天頻道（webhook）</h2>
          <p>把通知貼到整個團隊都看得到的頻道。在自動化規則加「貼到頻道」動作即可使用。</p>
        </div>
        <Button variant="primary" icon="plus" onClick={() => setDialog({ mode: 'create' })}>
          新增頻道
        </Button>
      </div>
      <div className="itg-card">
        {channels.length === 0 ? (
          <EmptyState
            icon="chat"
            title="還沒有頻道"
            description="支援 Discord、Slack、Microsoft Teams（Workflows）、Google Chat 與通用 JSON webhook。"
          />
        ) : (
          <ul className="itg-channels" aria-label="頻道">
            {channels.map((c) => (
              <li key={c.id} className="itg-channel">
                <div className="itg-channel-main">
                  <span className="itg-channel-name">
                    {c.name}
                    <Badge tone="neutral">{CHANNEL_KIND_LABELS[c.kind]}</Badge>
                    {c.usedByRules > 0 && <Badge tone="accent">{c.usedByRules} 條規則使用中</Badge>}
                  </span>
                  <span className="itg-channel-meta">{c.urlHint}</span>
                  <StatusLine
                    enabled={c.enabled}
                    paused={c.paused}
                    needsSecret={c.needsSecret}
                    lastOkAt={c.lastOkAt}
                    lastError={c.lastError}
                    lastErrorAt={c.lastErrorAt}
                  />
                  {testResult?.id === c.id &&
                    (testResult.ok ? (
                      <Alert tone="success">測試訊息已送出，請到頻道確認。</Alert>
                    ) : (
                      <Alert tone="danger">測試失敗：{testResult.error}</Alert>
                    ))}
                </div>
                <div className="itg-channel-actions">
                  <Button size="sm" variant="secondary" loading={testing === c.id} onClick={() => runTest(c)}>
                    發測試訊息
                  </Button>
                  <Menu
                    label={`「${c.name}」的操作`}
                    items={menu(c)}
                    align="end"
                    trigger={(p) => (
                      <Button
                        {...p}
                        size="sm"
                        variant="ghost"
                        icon="more"
                        iconOnly
                        aria-label={`「${c.name}」的操作`}
                      />
                    )}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {dialog?.mode === 'create' && (
        <ChannelDialog allowPrivate={allowPrivate} onClose={() => setDialog(null)} />
      )}
      {dialog?.mode === 'edit' && (
        <ChannelDialog channel={dialog.channel} allowPrivate={allowPrivate} onClose={() => setDialog(null)} />
      )}
      {dialog?.mode === 'delete' && (
        <DeleteChannelDialog channel={dialog.channel} onClose={() => setDialog(null)} />
      )}
    </section>
  );
}

function ChannelDialog({
  channel,
  allowPrivate,
  onClose,
}: {
  channel?: Channel;
  allowPrivate: boolean;
  onClose: () => void;
}) {
  const isNew = !channel;
  const [draft, setDraft] = useState<ChannelDraft>({
    kind: channel?.kind ?? 'discord',
    name: channel?.name ?? '',
    url: '',
    signingSecret: '',
  });
  const [tried, setTried] = useState(false);
  const create = useCreateChannel();
  const update = useUpdateChannel();
  const m = isNew ? create : update;
  const errors = validateChannelDraft(draft, isNew, allowPrivate);
  const serverField = m.isError ? fieldOf(m.error) : '';
  const serverMsg = m.isError ? errorMessage(m.error) : undefined;
  const err = (f: 'name' | 'url' | 'signingSecret') =>
    (tried ? errors[f] : undefined) ?? (serverField === f ? serverMsg : undefined);
  const set = (next: Partial<ChannelDraft>) => {
    setDraft((d) => ({ ...d, ...next }));
    if (m.isError) m.reset();
  };
  const howto = CHANNEL_HOWTO[draft.kind];

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setTried(true);
    if (Object.keys(errors).length) return;
    const done = () => {
      notifySuccess(isNew ? `已新增頻道「${draft.name.trim()}」，請按「發測試訊息」確認` : '頻道已更新');
      onClose();
    };
    if (isNew) {
      create.mutate(
        {
          kind: draft.kind,
          name: draft.name.trim(),
          url: draft.url.trim(),
          ...(draft.kind === 'webhook' ? { signingSecret: draft.signingSecret.trim() } : {}),
        },
        { onSuccess: done },
      );
    } else {
      update.mutate(
        {
          id: channel.id,
          name: draft.name.trim(),
          ...(draft.url.trim() ? { url: draft.url.trim() } : {}),
          ...(draft.kind === 'webhook' && draft.signingSecret.trim()
            ? { signingSecret: draft.signingSecret.trim() }
            : {}),
        },
        { onSuccess: done },
      );
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={isNew ? '新增頻道' : `編輯頻道「${channel.name}」`}
      size="md"
      dirty={!!(draft.url || draft.signingSecret || (isNew && draft.name))}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={m.isPending} onClick={() => submit()}>
            {isNew ? '新增' : '儲存'}
          </Button>
        </>
      }
    >
      <form className="itg-form" onSubmit={submit} noValidate aria-label={isNew ? '新增頻道' : '編輯頻道'}>
        {m.isError && !['name', 'url', 'signingSecret'].includes(serverField) && (
          <Alert tone="danger">{serverMsg}</Alert>
        )}
        {isNew && (
          <Field label="種類">
            <Select<ChannelKind>
              aria-label="頻道種類"
              value={draft.kind}
              options={CHANNEL_KINDS.map((k) => ({ value: k, label: CHANNEL_KIND_LABELS[k] }))}
              onChange={(v) => set({ kind: v })}
            />
          </Field>
        )}
        <p className="itg-howto">{howto.steps}</p>
        <Field label="名稱" hint="給自己看的，例如「實驗室 Discord #任務」" error={err('name')}>
          <Input value={draft.name} onChange={(e) => set({ name: e.target.value })} maxLength={60} />
        </Field>
        <Field
          label="Webhook 網址"
          hint={
            isNew
              ? '網址本身就是密鑰，會加密保存、之後不再顯示'
              : `目前：${channel.urlHint ?? '—'}；留空 = 不變`
          }
          error={err('url')}
        >
          <Input
            value={draft.url}
            onChange={(e) => set({ url: e.target.value })}
            placeholder={howto.placeholder}
            spellCheck={false}
            autoComplete="off"
          />
        </Field>
        {draft.kind === 'webhook' && (
          <div className="itg-secret-row">
            <Field
              label="簽章密鑰"
              hint={
                isNew
                  ? '接收端用它驗證 webhook-signature（HMAC-SHA256）；請先複製保存，之後不再顯示'
                  : '留空 = 不變'
              }
              error={err('signingSecret')}
            >
              <Input
                value={draft.signingSecret}
                onChange={(e) => set({ signingSecret: e.target.value })}
                spellCheck={false}
                autoComplete="off"
              />
            </Field>
            <Button
              type="button"
              variant="secondary"
              onClick={() => set({ signingSecret: generateSigningSecret() })}
            >
              隨機產生
            </Button>
          </div>
        )}
      </form>
    </Dialog>
  );
}

function DeleteChannelDialog({ channel, onClose }: { channel: Channel; onClose: () => void }) {
  const del = useDeleteChannel();
  return (
    <Dialog
      open
      onClose={onClose}
      role="alertdialog"
      size="sm"
      title={`刪除頻道「${channel.name}」？`}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="danger"
            loading={del.isPending}
            onClick={() =>
              del.mutate(channel.id, {
                onSuccess: () => {
                  notifySuccess('頻道已刪除');
                  onClose();
                },
              })
            }
          >
            刪除
          </Button>
        </>
      }
    >
      <p className="itg-hint">
        尚未送出的訊息會被略過。
        {channel.usedByRules > 0 &&
          ` 有 ${channel.usedByRules} 條自動化規則使用這個頻道，之後執行時會記錄失敗，請一併修改規則。`}
      </p>
    </Dialog>
  );
}

// ── 發送紀錄 ────────────────────────────────────────────

const FILTERS: { key: OutboxStatus | 'all'; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'pending', label: '等待寄送' },
  { key: 'digest', label: '等每日摘要' },
  { key: 'failed', label: '失敗' },
  { key: 'sent', label: '已寄出' },
];

function OutboxSection() {
  const [filter, setFilter] = useState<OutboxStatus | 'all'>('all');
  const query = useOutbox(filter);
  const retry = useRetryOutbox();
  return (
    <section className="itg-section" aria-labelledby="itg-log-title">
      <div className="itg-head">
        <div>
          <h2 id="itg-log-title">發送紀錄</h2>
          <p>最近 200 筆。只記狀態與本系統的錯誤訊息，不保存對方伺服器回應的內容；30 天後自動清除。</p>
        </div>
        <div className="itg-filter" role="group" aria-label="篩選">
          {FILTERS.map((f) => (
            <Button
              key={f.key}
              size="sm"
              variant={filter === f.key ? 'primary' : 'ghost'}
              aria-pressed={filter === f.key}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
            </Button>
          ))}
        </div>
      </div>
      <div className="itg-card itg-log-wrap">
        {query.isPending ? (
          <div className="itg-log-loading">
            <Skeleton height={120} />
          </div>
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : query.data.length === 0 ? (
          <EmptyState icon="inbox" title="沒有紀錄" />
        ) : (
          <table className="itg-log" aria-label="發送紀錄">
            <thead>
              <tr>
                <th scope="col">時間</th>
                <th scope="col">事件</th>
                <th scope="col">內容</th>
                <th scope="col">送到</th>
                <th scope="col">狀態</th>
                <th scope="col">
                  <span className="sr-only">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {query.data.map((r) => {
                const st = OUTBOX_STATUS_LABELS[r.status];
                return (
                  <tr key={r.id} data-status={r.status}>
                    <td className="itg-log-time">{formatDateTime(r.createdAt)}</td>
                    <td className="itg-log-nowrap">{OUTBOX_EVENT_LABELS[r.event] ?? r.event}</td>
                    <td className="itg-log-what">
                      {r.title}
                      {r.line && r.event !== 'test' && <span className="itg-log-line">{r.line}</span>}
                    </td>
                    <td>
                      {r.target}
                      <span className="itg-log-line">
                        {r.targetKind === 'email'
                          ? 'Email'
                          : (CHANNEL_KIND_LABELS[r.targetKind as ChannelKind] ?? r.targetKind)}
                      </span>
                    </td>
                    <td>
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {r.attempts > 0 && r.status !== 'sent' && (
                        <span className="itg-log-line">已試 {r.attempts} 次</span>
                      )}
                      {r.lastError && <span className="itg-log-error">{r.lastError}</span>}
                    </td>
                    <td>
                      {r.status === 'failed' && r.event !== 'test' && r.taskId != null && (
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={retry.isPending && retry.variables === r.id}
                          onClick={() =>
                            retry.mutate(r.id, { onSuccess: (res) => notifySuccess(res.message) })
                          }
                        >
                          重送
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
