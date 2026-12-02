import { useState, type ReactNode } from 'react';
import {
  DUE_SOON_MAX_DAYS,
  type AutomationAction,
  type AutomationRule,
  type AutomationScope,
  type TriggerType,
} from '../../../shared/automations.ts';
import { TASK_PRIORITIES, TASK_PRIORITY_LABELS } from '../../../shared/tasks.ts';
import { errorMessage } from '../../lib/api.ts';
import { useProjects, useProperties, useStatuses, useUsers } from '../../lib/hooks.ts';
import { notifySuccess } from '../../lib/toast.ts';
import { Alert, Button, Checkbox, Dialog, Field, Input, MultiSelect, Select } from '../../ui/index.ts';
import { ACTION_DEFS, actionDef } from './actions.ts';
import { ACTION_EDITORS } from './editorRegistry.ts';
import { useAutomationSchedule, useCreateRule, useUpdateRule } from './api.ts';
import {
  CATEGORY_LABELS,
  changeActionType,
  decodeStatusPick,
  DEFAULT_DUE_SOON_DAYS,
  draftFromRule,
  draftToInput,
  emptyDraft,
  encodeStatusPick,
  firstDoneStatusId,
  isScheduledTrigger,
  newAction,
  ruleSentence,
  TRIGGER_LABELS,
  validateDraft,
  type RuleDraft,
} from './model.ts';
import { TaskPicker } from './TaskPicker.tsx';
import { useLookups } from './useLookups.ts';

const NONE = 0; // Select 不接受 null：0 = 任何人 / 未指派

/**
 * 新增 / 編輯自動化規則。版面依「當…（觸發）→ 而且…（條件，只有全域規則）→ 就…（動作）」由上而下，
 * 底部即時顯示整條規則的一句話預覽。docs/design/automations.md §5
 */
export function RuleEditorDialog({
  open,
  onClose,
  scope,
  ownerTaskId = null,
  rule,
}: {
  open: boolean;
  onClose: () => void;
  scope: AutomationScope;
  /** 單一任務規則所屬任務 */
  ownerTaskId?: number | null;
  /** 編輯既有規則 */
  rule?: AutomationRule;
}) {
  if (!open) return null;
  return (
    <EditorBody
      onClose={onClose}
      scope={rule?.scope ?? scope}
      ownerTaskId={rule?.taskId ?? ownerTaskId}
      rule={rule}
    />
  );
}

function EditorBody({
  onClose,
  scope,
  ownerTaskId,
  rule,
}: {
  onClose: () => void;
  scope: AutomationScope;
  ownerTaskId: number | null;
  rule?: AutomationRule;
}) {
  const statuses = useStatuses().data;
  const doneId = firstDoneStatusId(statuses);
  const [draft, setDraft] = useState<RuleDraft>(() =>
    rule ? draftFromRule(rule) : emptyDraft(scope, ownerTaskId, doneId),
  );
  const [error, setError] = useState<string | null>(null);
  const lk = useLookups(rule?.tasks, { withTaskList: true });
  const create = useCreateRule();
  const update = useUpdateRule();
  const busy = create.isPending || update.isPending;
  const problem = validateDraft(draft);

  const set = (patch: Partial<RuleDraft>) => {
    setError(null);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const setTrigger = (patch: Partial<RuleDraft['trigger']>) =>
    set({ trigger: { ...draft.trigger, ...patch } });
  const setAction = (i: number, next: AutomationAction) =>
    set({ actions: draft.actions.map((a, j) => (j === i ? next : a)) });

  const save = () => {
    if (problem) {
      setError(problem);
      return;
    }
    const input = draftToInput(draft, lk);
    const onError = (err: unknown) => setError(detailMessage(err));
    if (rule) {
      const { name, enabled, trigger, conditions, actions } = input;
      update.mutate(
        { id: rule.id, patch: { name, enabled, trigger, conditions, actions } },
        {
          onSuccess: () => {
            notifySuccess('已儲存自動化規則');
            onClose();
          },
          onError,
        },
      );
    } else {
      create.mutate(input, {
        onSuccess: () => {
          notifySuccess('已建立自動化規則');
          onClose();
        },
        onError,
      });
    }
  };

  const title = rule
    ? '編輯自動化規則'
    : scope === 'global'
      ? '新增全域自動化規則'
      : '新增本任務的自動化規則';
  const dirty =
    JSON.stringify(draft) !==
    JSON.stringify(rule ? draftFromRule(rule) : emptyDraft(scope, ownerTaskId, doneId));

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      size="lg"
      dirty={dirty}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" loading={busy} onClick={save}>
            {rule ? '儲存' : '建立規則'}
          </Button>
        </>
      }
    >
      <div className="auto-editor">
        <Field label="名稱" hint="可留空，系統會用規則內容命名">
          <Input
            value={draft.name}
            maxLength={100}
            placeholder="例如：實作完成後自動結案審查"
            onChange={(e) => set({ name: e.target.value })}
          />
        </Field>

        <fieldset className="auto-editor-block">
          <legend className="auto-editor-legend">當…</legend>
          <TriggerFields draft={draft} setTrigger={setTrigger} ownerTaskId={ownerTaskId} />
        </fieldset>

        {draft.scope === 'global' && <ConditionFields draft={draft} set={set} />}

        <fieldset className="auto-editor-block">
          <legend className="auto-editor-legend">就…</legend>
          <ol className="auto-action-list">
            {draft.actions.map((a, i) => (
              <ActionRow
                key={i}
                index={i}
                action={a}
                draft={draft}
                ownerTaskId={ownerTaskId}
                doneId={doneId}
                onChange={(next) => setAction(i, next)}
                onRemove={
                  draft.actions.length > 1
                    ? () => set({ actions: draft.actions.filter((_, j) => j !== i) })
                    : undefined
                }
              />
            ))}
          </ol>
          {draft.actions.length < 10 && (
            <Button
              variant="ghost"
              size="sm"
              icon="plus"
              onClick={() =>
                set({
                  actions: [...draft.actions, newAction('add_comment', draft.scope, ownerTaskId, doneId)],
                })
              }
            >
              再加一個動作
            </Button>
          )}
        </fieldset>

        <Checkbox
          label="啟用這條規則"
          checked={draft.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
        />

        <div className="auto-preview" aria-live="polite">
          <span className="auto-preview-label">預覽</span>
          <span data-testid="auto-preview">
            {problem ? `（${problem}）` : ruleSentence(draft, lk, ownerTaskId)}
          </span>
        </div>
        {error && (
          <Alert tone="danger" onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
      </div>
    </Dialog>
  );
}

/** 驗證失敗時優先顯示後端指出的欄位訊息 */
function detailMessage(err: unknown): string {
  const details = (err as { details?: unknown })?.details;
  if (Array.isArray(details) && details[0] && typeof details[0].message === 'string')
    return details[0].message;
  return errorMessage(err);
}

function TriggerFields({
  draft,
  setTrigger,
  ownerTaskId,
}: {
  draft: RuleDraft;
  setTrigger: (patch: Partial<RuleDraft['trigger']>) => void;
  ownerTaskId: number | null;
}) {
  const statuses = useStatuses().data ?? [];
  const users = (useUsers().data ?? []).filter((u) => u.isActive);
  const t = draft.trigger;
  const types = (Object.keys(TRIGGER_LABELS) as TriggerType[]).filter(
    (k) => draft.scope === 'global' || k !== 'task_created',
  );
  const statusOptions = [
    { value: 'any', label: '任何狀態' },
    ...statuses.map((s) => ({ value: `s:${s.id}`, label: s.name })),
  ];
  return (
    <div className="auto-grid">
      {draft.scope === 'task' && (
        <PickerField
          label="哪個任務"
          hint={ownerTaskId != null ? '可以選本任務，也可以選別人負責的任務' : undefined}
        >
          <TaskPicker
            label="要監看的任務"
            value={t.taskId}
            onChange={(task) => setTrigger({ taskId: task.id })}
            autoFocus={t.taskId == null}
          />
        </PickerField>
      )}
      <Field label="發生什麼事">
        <Select<TriggerType>
          aria-label="觸發條件"
          value={t.type}
          options={types.map((k) => ({ value: k, label: TRIGGER_LABELS[k] }))}
          onChange={(v) =>
            setTrigger(
              v === 'due_soon' && t.days == null ? { type: v, days: DEFAULT_DUE_SOON_DAYS } : { type: v },
            )
          }
        />
      </Field>
      {t.type === 'due_soon' && (
        <Field label="到期前幾天" hint="0 = 到期當天">
          <Input
            type="number"
            inputMode="numeric"
            aria-label="到期前幾天"
            min={0}
            max={DUE_SOON_MAX_DAYS}
            step={1}
            value={t.days ?? ''}
            onChange={(e) =>
              setTrigger({ days: e.target.value === '' ? undefined : Math.trunc(Number(e.target.value)) })
            }
          />
        </Field>
      )}
      {isScheduledTrigger(t.type) && <ScheduleHint />}
      {t.type === 'status_changed' && (
        <>
          <Field label="從">
            <Select<string>
              aria-label="原本的狀態"
              value={encodeStatusPick(t.fromStatusId)}
              options={statusOptions}
              onChange={(v) => setTrigger({ fromStatusId: decodeStatusPick(v).statusId })}
            />
          </Field>
          <Field label="變成">
            <Select<string>
              aria-label="變成的狀態"
              value={encodeStatusPick(t.toStatusId, t.toCategory)}
              options={[
                { value: 'cat:done', label: `完成（${CATEGORY_LABELS.done}）` },
                ...statusOptions,
                { value: 'cat:doing', label: CATEGORY_LABELS.doing },
                { value: 'cat:todo', label: CATEGORY_LABELS.todo },
              ]}
              onChange={(v) => {
                const d = decodeStatusPick(v);
                setTrigger({ toStatusId: d.statusId, toCategory: d.category });
              }}
            />
          </Field>
        </>
      )}
      {t.type === 'assignee_changed' && (
        <Field label="指派給">
          <Select<number>
            aria-label="指派給誰時"
            value={t.assigneeId ?? NONE}
            options={[
              { value: NONE, label: '任何人' },
              ...users.map((u) => ({ value: u.id, label: u.displayName })),
            ]}
            onChange={(v) => setTrigger({ assigneeId: v === NONE ? null : v })}
          />
        </Field>
      )}
    </div>
  );
}

/** 日期觸發的說明：什麼時候檢查、不重複 */
function ScheduleHint() {
  const s = useAutomationSchedule().data;
  const when = s ? `每天 ${s.time} ` : '每天固定時間';
  return (
    <p className="auto-schedule-hint" data-testid="auto-schedule-hint">
      {when}
      檢查一次（服務停機錯過時，啟動後補檢查）。已完成的任務不會觸發；同一個任務的同一個日期只觸發一次，日期改了才會再觸發。
      {s && !s.enabled && ' 目前伺服器未啟用排程，只有管理者按「立即檢查」時才會執行。'}
    </p>
  );
}

function ConditionFields({ draft, set }: { draft: RuleDraft; set: (patch: Partial<RuleDraft>) => void }) {
  const projects = (useProjects().data ?? []).filter(
    (p) => !p.isArchived || draft.conditions.projectIds?.includes(p.id),
  );
  const users = useUsers().data ?? [];
  const props = (useProperties().data ?? []).filter((p) => p.type === 'select' || p.type === 'multi_select');
  const c = draft.conditions;
  const setC = (patch: Partial<RuleDraft['conditions']>) => set({ conditions: { ...c, ...patch } });
  const prop = props.find((p) => p.id === c.property?.propertyId);
  return (
    <fieldset className="auto-editor-block">
      <legend className="auto-editor-legend">而且（可不填）</legend>
      <div className="auto-conditions">
        <MultiSelect<number>
          label="專案"
          aria-label="條件：專案"
          value={c.projectIds ?? []}
          options={projects.map((p) => ({ value: p.id, label: p.name }))}
          onChange={(v) => setC({ projectIds: v })}
        />
        <MultiSelect<number>
          label="負責人"
          aria-label="條件：負責人"
          value={(c.assigneeIds ?? []).map((x) => x ?? NONE)}
          options={[
            { value: NONE, label: '未指派' },
            ...users.map((u) => ({ value: u.id, label: u.displayName })),
          ]}
          onChange={(v) => setC({ assigneeIds: v.map((x) => (x === NONE ? null : x)) })}
        />
        <MultiSelect<string>
          label="優先度"
          aria-label="條件：優先度"
          value={c.priorities ?? []}
          options={TASK_PRIORITIES.map((p) => ({ value: p, label: TASK_PRIORITY_LABELS[p] }))}
          onChange={(v) => setC({ priorities: v })}
        />
        {props.length > 0 && (
          <>
            <Select<number>
              aria-label="條件：標籤欄位"
              value={c.property?.propertyId ?? NONE}
              options={[
                { value: NONE, label: '不限標籤' },
                ...props.map((p) => ({ value: p.id, label: p.name })),
              ]}
              onChange={(v) => setC({ property: v === NONE ? undefined : { propertyId: v, optionIds: [] } })}
            />
            {prop && (
              <MultiSelect<string>
                label={prop.name}
                aria-label={`條件：${prop.name}包含`}
                value={c.property?.optionIds ?? []}
                options={prop.options.map((o) => ({ value: o.id, label: o.label }))}
                onChange={(v) => setC({ property: { propertyId: prop.id, optionIds: v } })}
              />
            )}
          </>
        )}
      </div>
    </fieldset>
  );
}

/** 欄位標籤 + 任務搜尋（TaskPicker 不是單一表單控制項，不套 Field） */
function PickerField({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="ui-field auto-picker-field">
      <span className="ui-label">{label}</span>
      {children}
      {hint && <span className="ui-hint">{hint}</span>}
    </div>
  );
}

type TargetPick = 'trigger' | 'owner' | 'other';

function ActionRow({
  index,
  action,
  draft,
  ownerTaskId,
  doneId,
  onChange,
  onRemove,
}: {
  index: number;
  action: AutomationAction;
  draft: RuleDraft;
  ownerTaskId: number | null;
  doneId: number | null;
  onChange: (next: AutomationAction) => void;
  onRemove?: () => void;
}) {
  const def = actionDef(action.type);
  const Editor = ACTION_EDITORS[action.type];
  const target: TargetPick =
    (action.target ?? 'trigger') === 'trigger'
      ? 'trigger'
      : ownerTaskId != null && action.taskId === ownerTaskId
        ? 'owner'
        : 'other';
  const [picking, setPicking] = useState(target === 'other');
  const shownTarget: TargetPick = picking ? 'other' : target;
  const targetOptions: { value: TargetPick; label: string }[] = [
    ...(ownerTaskId != null ? [{ value: 'owner' as const, label: '本任務' }] : []),
    { value: 'trigger', label: draft.scope === 'task' ? '被監看的那個任務' : '觸發的那個任務' },
    { value: 'other', label: '指定其他任務…' },
  ];
  return (
    <li className="auto-action" data-testid="auto-action">
      <div className="auto-action-head">
        <span className="auto-action-index">{index + 1}</span>
        <Select<string>
          aria-label={`動作 ${index + 1} 的類型`}
          value={action.type}
          options={ACTION_DEFS.map((d) => ({ value: d.type, label: d.label }))}
          onChange={(v) => onChange(changeActionType(action, v, doneId))}
        />
        {onRemove && (
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            icon="x"
            aria-label={`移除動作 ${index + 1}`}
            onClick={onRemove}
          />
        )}
      </div>
      <div className="auto-grid">
        {def.hasTarget && (
          <Field label="對哪個任務">
            <Select<TargetPick>
              aria-label={`動作 ${index + 1} 的目標`}
              value={shownTarget}
              options={targetOptions}
              onChange={(v) => {
                setPicking(v === 'other');
                if (v === 'trigger') onChange({ ...action, target: 'trigger', taskId: undefined });
                else if (v === 'owner' && ownerTaskId != null)
                  onChange({ ...action, target: 'task', taskId: ownerTaskId });
                else if (v === 'other') onChange({ ...action, target: 'task', taskId: undefined });
              }}
            />
          </Field>
        )}
        {def.hasTarget && shownTarget === 'other' && (
          <PickerField label="指定的任務">
            <TaskPicker
              label={`動作 ${index + 1} 要套用的任務`}
              value={action.target === 'task' && action.taskId !== ownerTaskId ? action.taskId : null}
              onChange={(t) => onChange({ ...action, target: 'task', taskId: t.id })}
            />
          </PickerField>
        )}
        {Editor ? <Editor action={action} onChange={onChange} /> : null}
      </div>
    </li>
  );
}
