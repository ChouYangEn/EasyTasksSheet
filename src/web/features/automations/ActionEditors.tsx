import type { AutomationAction } from '../../../shared/automations.ts';
import {
  CHANNEL_KIND_LABELS,
  DELIVERY_CHANNEL_LABELS,
  DELIVERY_CHANNELS,
  NOTIFY_TARGET_LABELS,
  NOTIFY_TARGET_TOKENS,
} from '../../../shared/notifications.ts';
import { useStatuses, useUsers } from '../../lib/hooks.ts';
import { Checkbox, Field, MultiSelect, Select, Textarea } from '../../ui/index.ts';
import { useChannelNames, useNotificationPrefs } from '../integrations/api.ts';
import { notifyChannels } from './actions.ts';

/*
 * 各動作類型的表單欄位（docs/design/automations.md「擴充動作」）。
 * 新增動作類型：actions.ts 的 ACTION_DEFS 加描述 / 檢查，這裡加表單元件，再登記到 editorRegistry.ts 的 ACTION_EDITORS。
 * 元件只負責該類型自己的欄位；「對哪個任務」由 RuleEditorDialog 統一處理（ActionDef.hasTarget）。
 */

export type ActionEditorProps = {
  action: AutomationAction;
  onChange: (next: AutomationAction) => void;
};

const NONE = 0; // Select 不接受 null：以 0 代表「未指派」

export function SetStatusEditor({ action, onChange }: ActionEditorProps) {
  const statuses = useStatuses().data ?? [];
  return (
    <Field label="改成">
      <Select<number>
        aria-label="改成的狀態"
        value={typeof action.statusId === 'number' ? action.statusId : null}
        placeholder="選擇狀態"
        options={statuses.map((s) => ({ value: s.id, label: s.name }))}
        onChange={(v) => onChange({ ...action, statusId: v })}
      />
    </Field>
  );
}

export function SetAssigneeEditor({ action, onChange }: ActionEditorProps) {
  const users = (useUsers().data ?? []).filter((u) => u.isActive || u.id === action.assigneeId);
  return (
    <Field label="指派給">
      <Select<number>
        aria-label="指派給"
        value={typeof action.assigneeId === 'number' ? action.assigneeId : NONE}
        options={[
          { value: NONE, label: '未指派（清除負責人）' },
          ...users.map((u) => ({ value: u.id, label: u.displayName })),
        ]}
        onChange={(v) => onChange({ ...action, assigneeId: v === NONE ? null : v })}
      />
    </Field>
  );
}

export function AddCommentEditor({ action, onChange }: ActionEditorProps) {
  return (
    <Field
      label="留言內容"
      hint="可用 {task}（觸發的任務標題）、{status}（它現在的狀態）、{actor}（觸發的人）、{due}（到期日）、@帳號 提及"
    >
      <Textarea
        aria-label="留言內容"
        rows={3}
        maxLength={2000}
        value={typeof action.body === 'string' ? action.body : ''}
        placeholder="例如：{task} 已完成，請接手審查"
        onChange={(e) => onChange({ ...action, body: e.target.value })}
      />
    </Field>
  );
}

// ── 通知類動作（docs/design/notifications.md）──────────────

const MESSAGE_HINT =
  '選填；可用 {task}、{status}、{actor}。留空時寫入觸發的事件（例如「『B』的狀態：進行中 → 完成」）';

/** 「通知成員」：收件對象（關係、角色、指定成員）＋ 通知方式（站內 / Email）＋ 自訂訊息 */
export function NotifyUsersEditor({ action, onChange }: ActionEditorProps) {
  const users = (useUsers().data ?? []).filter((u) => u.isActive);
  // 寄信是否已設定（個人偏好 API 會回 emailConfigured；這裡只用來決定 Email 能不能勾）
  const emailConfigured = useNotificationPrefs().data?.emailConfigured ?? false;
  const channels = notifyChannels(action);
  const toggleChannel = (c: (typeof DELIVERY_CHANNELS)[number], on: boolean) =>
    onChange({
      ...action,
      channels: DELIVERY_CHANNELS.filter((x) => (x === c ? on : channels.includes(x))),
    });
  const value = Array.isArray(action.to) ? action.to.filter((x): x is string => typeof x === 'string') : [];
  const options = [
    ...NOTIFY_TARGET_TOKENS.map((t) => ({ value: t as string, label: NOTIFY_TARGET_LABELS[t]! })),
    ...(['role:manager', 'role:root', 'role:user'] as const).map((t) => ({
      value: t as string,
      label: NOTIFY_TARGET_LABELS[t]!,
    })),
    ...users.map((u) => ({ value: `user:${u.id}`, label: u.displayName })),
  ];
  return (
    <>
      <div className="ui-field auto-picker-field">
        <span className="ui-label">通知誰</span>
        <MultiSelect<string>
          label="收件對象"
          aria-label="通知誰"
          value={value}
          options={options}
          onChange={(v) => onChange({ ...action, to: v })}
        />
        <span className="ui-hint">停用的成員不會收到；Email 另外略過沒填 Email 或關閉 Email 通知的人。</span>
      </div>
      <div className="ui-field auto-picker-field" role="group" aria-label="通知方式">
        <span className="ui-label">通知方式</span>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {DELIVERY_CHANNELS.map((c) => {
            const unavailable = c === 'email' && !emailConfigured && !channels.includes('email');
            return (
              <Checkbox
                key={c}
                label={`${DELIVERY_CHANNEL_LABELS[c]}${c === 'email' && !emailConfigured ? '（尚未設定寄信）' : ''}`}
                checked={channels.includes(c)}
                disabled={unavailable}
                onChange={(e) => toggleChannel(c, e.target.checked)}
              />
            );
          })}
        </div>
        <span className="ui-hint">
          站內通知出現在對方右上角的鈴鐺，不需要任何帳號；Email 需要超級管理員先在「通知與串聯」設定寄信。
        </span>
      </div>
      <Field label="訊息" hint={MESSAGE_HINT}>
        <Textarea
          aria-label="通知訊息"
          rows={2}
          maxLength={500}
          value={typeof action.message === 'string' ? action.message : ''}
          placeholder="例如：{task} 已完成，請接手審查"
          onChange={(e) => onChange({ ...action, message: e.target.value })}
        />
      </Field>
    </>
  );
}

/** 「貼到頻道」：頻道（超級管理員在「通知與串聯」新增）＋ 自訂訊息 */
export function PostToChannelEditor({ action, onChange }: ActionEditorProps) {
  const channels = useChannelNames().data ?? [];
  const current = typeof action.channelId === 'number' ? action.channelId : null;
  return (
    <>
      <Field
        label="頻道"
        hint={
          channels.length === 0
            ? '還沒有頻道：請超級管理員到「通知與串聯」新增 Discord / Slack 等頻道'
            : undefined
        }
      >
        <Select<number>
          aria-label="貼到哪個頻道"
          value={current}
          placeholder="選擇頻道"
          options={channels
            .filter((c) => c.enabled || c.id === current)
            .map((c) => ({
              value: c.id,
              label: `${c.name}（${CHANNEL_KIND_LABELS[c.kind]}）${c.enabled ? '' : ' · 已停用'}`,
            }))}
          onChange={(v) => onChange({ ...action, channelId: v })}
        />
      </Field>
      <Field label="訊息" hint={MESSAGE_HINT}>
        <Textarea
          aria-label="頻道訊息"
          rows={2}
          maxLength={500}
          value={typeof action.message === 'string' ? action.message : ''}
          placeholder="例如：{task} 已完成"
          onChange={(e) => onChange({ ...action, message: e.target.value })}
        />
      </Field>
    </>
  );
}
