import type { AutomationAction } from '../../../shared/automations.ts';
import { useStatuses, useUsers } from '../../lib/hooks.ts';
import { Field, Select, Textarea } from '../../ui/index.ts';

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
      hint="可用 {task}（觸發的任務標題）、{status}（它現在的狀態）、{actor}（觸發的人）、@帳號 提及"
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
