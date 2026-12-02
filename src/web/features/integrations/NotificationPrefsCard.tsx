import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router';
import { NOTIFY_EVENTS, NOTIFY_EVENT_LABELS, type NotificationPrefs } from '../../../shared/notifications.ts';
import { ApiError, errorMessage } from '../../lib/api.ts';
import { notifySuccess } from '../../lib/toast.ts';
import { Alert, Button, Checkbox, ErrorState, Field, Input, Select, Skeleton } from '../../ui/index.ts';
import { disableDesktopNotify, enableDesktopNotify, useDesktopNotify } from '../inbox/desktop.ts';
import { useNotificationPrefs, useSendMyTest, useUpdateNotificationPrefs } from './api.ts';
import {
  EMAIL_MODE_OPTIONS,
  HOUR_OPTIONS,
  emailUnavailableReason,
  prefsDraft,
  prefsPatch,
  validateEmailAddress,
  type PrefsDraft,
} from './model.ts';
import './integrations.css';

/**
 * 個人設定的「通知方式」卡片（docs/design/notifications.md §2、§15）：
 * 每類事件分別選「站內 / Email」、每日提醒時間、桌面通知（本瀏覽器）、Email 地址與寄送方式。
 */
export function NotificationPrefsCard() {
  const query = useNotificationPrefs();
  const ref = useRef<HTMLElement>(null);
  const location = useLocation();
  // 從鈴鐺的「通知設定」過來時捲到這張卡片
  useEffect(() => {
    if (location.hash === '#notifications' && query.data) ref.current?.scrollIntoView({ block: 'start' });
  }, [location.hash, query.data]);
  return (
    <section ref={ref} id="notifications" className="settings-card" aria-labelledby="settings-notify-title">
      <header className="settings-card-head">
        <h3 id="settings-notify-title">通知方式</h3>
        <p>
          任務指派給你、有人 @ 你、你相關的任務有新留言時通知你。站內通知出現在右上角的鈴鐺，不需要任何帳號。
        </p>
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

  const emailOff = emailUnavailableReason(prefs, draft);
  return (
    <form className="settings-form" onSubmit={submit} noValidate aria-label="通知設定">
      {!prefs.enabled && (
        <Alert tone="warning">伺服器已關閉通知功能（NOTIFY_ENABLED=false），目前不會送出任何通知。</Alert>
      )}
      {mutation.isError && !emailError && <Alert tone="danger">{errorMessage(mutation.error)}</Alert>}

      <fieldset className="ntf-fieldset" disabled={mutation.isPending}>
        <legend className="ui-label">要通知我的事</legend>
        <table className="ntf-matrix">
          <thead>
            <tr>
              <th scope="col">事件</th>
              <th scope="col">站內</th>
              <th scope="col" title={emailOff ?? undefined}>
                Email
              </th>
            </tr>
          </thead>
          <tbody>
            {NOTIFY_EVENTS.map((ev) => (
              <tr key={ev}>
                <th scope="row">{NOTIFY_EVENT_LABELS[ev]}</th>
                <td>
                  <Checkbox
                    aria-label={`${NOTIFY_EVENT_LABELS[ev]}：站內通知`}
                    checked={draft.inboxEvents[ev]}
                    onChange={(e) => set({ inboxEvents: { ...draft.inboxEvents, [ev]: e.target.checked } })}
                  />
                </td>
                <td>
                  <Checkbox
                    aria-label={`${NOTIFY_EVENT_LABELS[ev]}：Email`}
                    checked={draft.events[ev] && !emailOff}
                    disabled={!!emailOff}
                    title={emailOff ?? undefined}
                    onChange={(e) => set({ events: { ...draft.events, [ev]: e.target.checked } })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {emailOff && <p className="ntf-muted">Email 欄不能勾：{emailOff}。站內通知不受影響。</p>}
        <p className="ntf-muted">
          自己做的修改不會通知自己。自動化規則的「通知成員」不受這些勾選影響（Email 的「關閉」仍有效）。
        </p>
      </fieldset>

      <Field
        label="每日提醒時間"
        hint="「今天到期 / 已逾期」的站內提醒在這個時間送出；Email 每日摘要也在這個時間寄出（台北時間）"
      >
        <Select<number>
          aria-label="每日提醒時間"
          value={draft.digestHour}
          options={HOUR_OPTIONS}
          onChange={(v) => set({ digestHour: v })}
          disabled={mutation.isPending}
        />
      </Field>

      <DesktopNotifyRow />

      <fieldset className="ntf-fieldset ntf-email" disabled={mutation.isPending}>
        <legend className="ui-label">Email 寄送</legend>
        {prefs.enabled && !prefs.emailConfigured && (
          <Alert tone="info">
            管理員尚未設定寄信（SMTP），Email 通知暫時不能用；站內通知照常運作。你仍可以先填好 Email。
          </Alert>
        )}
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
          />
        </Field>
        <div className="ntf-modes" role="radiogroup" aria-label="Email 寄送方式">
          {EMAIL_MODE_OPTIONS.map((o) => (
            <label key={o.value} className="ntf-mode" data-checked={draft.emailMode === o.value}>
              <input
                type="radio"
                name="ntf-email-mode"
                value={o.value}
                checked={draft.emailMode === o.value}
                onChange={() => set({ emailMode: o.value })}
              />
              <span className="ntf-mode-label">{o.label}</span>
              <span className="ntf-mode-hint">{o.hint}</span>
            </label>
          ))}
        </div>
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

/** 桌面通知（只影響這個瀏覽器；EasyTasks 分頁開著時才會跳） */
function DesktopNotifyRow() {
  const { support, enabled } = useDesktopNotify();
  const [busy, setBusy] = useState(false);
  // 瀏覽器不支援或不是安全連線（http）時整段隱藏（docs/design/notifications.md §15.5）
  if (support === 'unsupported' || support === 'insecure') return null;
  return (
    <div className="ntf-desktop" role="group" aria-label="桌面通知">
      <div className="ntf-desktop-text">
        <span className="ui-label">桌面通知（這個瀏覽器）</span>
        <span className="ntf-muted">
          {support === 'denied'
            ? '瀏覽器已封鎖這個網站的通知。要開啟：按網址列左側的網站資訊圖示，把「通知」改成「允許」，再回到這裡。'
            : enabled
              ? '已開啟：EasyTasks 分頁開著但不在前景時，新通知會跳出系統通知；關掉所有 EasyTasks 分頁就不會跳。'
              : 'EasyTasks 分頁開著但不在前景時，用系統通知提醒你（需要瀏覽器授權）。'}
        </span>
      </div>
      {support !== 'denied' &&
        (enabled ? (
          <Button type="button" variant="secondary" size="sm" onClick={disableDesktopNotify}>
            關閉桌面通知
          </Button>
        ) : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            icon="bell"
            loading={busy}
            onClick={() => {
              setBusy(true);
              void enableDesktopNotify().then((s) => {
                setBusy(false);
                if (s === 'granted') notifySuccess('已開啟桌面通知');
              });
            }}
          >
            開啟桌面通知
          </Button>
        ))}
    </div>
  );
}
