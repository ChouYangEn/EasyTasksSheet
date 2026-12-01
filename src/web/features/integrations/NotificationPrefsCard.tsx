import { useState, type FormEvent } from 'react';
import { NOTIFY_EVENTS, NOTIFY_EVENT_LABELS, type NotificationPrefs } from '../../../shared/notifications.ts';
import { ApiError, errorMessage } from '../../lib/api.ts';
import { notifySuccess } from '../../lib/toast.ts';
import { Alert, Button, Checkbox, ErrorState, Field, Input, Select, Skeleton } from '../../ui/index.ts';
import { useNotificationPrefs, useSendMyTest, useUpdateNotificationPrefs } from './api.ts';
import {
  EMAIL_MODE_OPTIONS,
  HOUR_OPTIONS,
  prefsDraft,
  prefsPatch,
  validateEmailAddress,
  type PrefsDraft,
} from './model.ts';
import './integrations.css';

/** 個人設定的「通知」卡片（docs/design/notifications.md §個人設定） */
export function NotificationPrefsCard() {
  const query = useNotificationPrefs();
  return (
    <section className="settings-card" aria-labelledby="settings-notify-title">
      <header className="settings-card-head">
        <h3 id="settings-notify-title">Email 通知</h3>
        <p>任務指派給你、有人 @ 你、你相關的任務有新留言時，寄 Email 給你。</p>
      </header>
      {query.isPending ? (
        <Skeleton height={160} />
      ) : query.isError || !query.data ? (
        <ErrorState error={query.error} title="無法載入通知設定" onRetry={() => void query.refetch()} />
      ) : (
        // 資料內容變了（例如儲存後）才以新資料重建表單；單純重抓不會清掉尚未儲存的修改
        <PrefsForm key={JSON.stringify(query.data)} prefs={query.data} />
      )}
    </section>
  );
}

function PrefsForm({ prefs }: { prefs: NotificationPrefs }) {
  const [draft, setDraft] = useState<PrefsDraft>(() => prefsDraft(prefs));
  const mutation = useUpdateNotificationPrefs();
  const test = useSendMyTest();

  const patch = prefsPatch(draft, prefs);
  const dirty = Object.keys(patch).length > 0;
  const emailError =
    validateEmailAddress(draft.email) ??
    (mutation.isError &&
    mutation.error instanceof ApiError &&
    (mutation.error.details as { field?: string })?.field === 'email'
      ? errorMessage(mutation.error)
      : undefined);
  const set = (next: Partial<PrefsDraft>) => {
    setDraft((d) => ({ ...d, ...next }));
    if (mutation.isError) mutation.reset();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!dirty || emailError) return;
    mutation.mutate(patch, { onSuccess: () => notifySuccess('通知設定已儲存') });
  };

  const off = draft.emailMode === 'off';
  return (
    <form className="settings-form" onSubmit={submit} noValidate aria-label="通知設定">
      {!prefs.enabled && (
        <Alert tone="warning">伺服器已關閉通知功能（NOTIFY_ENABLED=false），目前不會寄出任何通知。</Alert>
      )}
      {prefs.enabled && !prefs.emailConfigured && (
        <Alert tone="info">管理員尚未設定寄信，設定好之前不會寄出通知；你仍可以先填好 Email 與偏好。</Alert>
      )}
      {mutation.isError && !emailError && <Alert tone="danger">{errorMessage(mutation.error)}</Alert>}
      <Field
        label="Email"
        hint="通知會寄到這裡；只有你和成員管理者看得到。留空 = 不收信。"
        error={emailError}
      >
        <Input
          type="email"
          value={draft.email}
          onChange={(e) => set({ email: e.target.value })}
          autoComplete="email"
          placeholder="name@ntu.edu.tw"
          spellCheck={false}
          disabled={mutation.isPending}
        />
      </Field>
      <fieldset className="ntf-fieldset">
        <legend className="ui-label">寄送方式</legend>
        <div className="ntf-modes" role="radiogroup" aria-label="寄送方式">
          {EMAIL_MODE_OPTIONS.map((o) => (
            <label key={o.value} className="ntf-mode" data-checked={draft.emailMode === o.value}>
              <input
                type="radio"
                name="ntf-email-mode"
                value={o.value}
                checked={draft.emailMode === o.value}
                onChange={() => set({ emailMode: o.value })}
                disabled={mutation.isPending}
              />
              <span className="ntf-mode-label">{o.label}</span>
              <span className="ntf-mode-hint">{o.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <Field label="每日摘要時間" hint="每日摘要（含今天到期與已逾期的任務）在這個時間寄出（台北時間）">
        <Select<number>
          aria-label="每日摘要時間"
          value={draft.digestHour}
          options={HOUR_OPTIONS}
          onChange={(v) => set({ digestHour: v })}
          disabled={off || mutation.isPending}
        />
      </Field>
      <fieldset className="ntf-fieldset" disabled={off || mutation.isPending}>
        <legend className="ui-label">要通知我的事</legend>
        <div className="ntf-events">
          {NOTIFY_EVENTS.map((ev) => (
            <Checkbox
              key={ev}
              label={NOTIFY_EVENT_LABELS[ev]}
              checked={draft.events[ev]}
              onChange={(e) => set({ events: { ...draft.events, [ev]: e.target.checked } })}
            />
          ))}
        </div>
        <p className="ntf-muted">
          自己做的修改不會通知自己。自動化規則設定的通知不受這些勾選影響（但「關閉」仍有效）。
        </p>
      </fieldset>
      <div className="settings-actions">
        <Button
          type="submit"
          variant="primary"
          disabled={!dirty || !!emailError}
          loading={mutation.isPending}
        >
          儲存通知設定
        </Button>
        <Button
          type="button"
          variant="secondary"
          icon="bell"
          disabled={!prefs.email || dirty || !prefs.emailConfigured}
          loading={test.isPending}
          onClick={() =>
            test.mutate(undefined, {
              onSuccess: (r) => {
                if (r.ok) notifySuccess(`測試信已寄到 ${r.to ?? prefs.email}`);
              },
            })
          }
        >
          寄測試信給我
        </Button>
      </div>
      {test.data && !test.data.ok && <Alert tone="danger">測試信寄送失敗：{test.data.error}</Alert>}
      {test.isError && <Alert tone="danger">{errorMessage(test.error)}</Alert>}
    </form>
  );
}
