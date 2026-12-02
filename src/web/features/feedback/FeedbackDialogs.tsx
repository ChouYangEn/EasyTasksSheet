import { useState } from 'react';
import {
  FEEDBACK_KIND_LABELS,
  FEEDBACK_STATUS_LABELS,
  type FeedbackItem,
  type FeedbackKind,
  type FeedbackUpdateInput,
} from '../../../shared/feedback.ts';
import { errorMessage } from '../../lib/api.ts';
import { todayString } from '../../lib/format.ts';
import { useProjects, useUsers, useUsersById } from '../../lib/hooks.ts';
import { openTask } from '../../lib/openTask.ts';
import { notifySuccess } from '../../lib/toast.ts';
import {
  Alert,
  Avatar,
  Badge,
  Button,
  DateInput,
  Dialog,
  Field,
  Input,
  Select,
  Textarea,
  UpdatedAt,
} from '../../ui/index.ts';
import { formatShortYmd } from '../../lib/dates.ts';
import { useConvertFeedback, useDeleteFeedback, useUpdateFeedback } from './api.ts';
import { KindSegmented } from './FeedbackList.tsx';
import { convertDescription } from './model.ts';

const STATUS_TONE = { open: 'neutral', converted: 'accent', resolved: 'success' } as const;
const UNASSIGNED = 0;

type Draft = {
  kind: FeedbackKind;
  title: string;
  body: string;
  assigneeId: number | null;
};

const toDraft = (item: FeedbackItem): Draft => ({
  kind: item.kind,
  title: item.title,
  body: item.body,
  assigneeId: item.assigneeId,
});

/** 只取出有改動的欄位（PATCH 只送改動欄位） */
function diff(item: FeedbackItem, d: Draft): FeedbackUpdateInput {
  const patch: FeedbackUpdateInput = {};
  if (d.kind !== item.kind) patch.kind = d.kind;
  if (d.title.trim() !== item.title) patch.title = d.title.trim();
  if (d.body !== item.body) patch.body = d.body;
  if (d.assigneeId !== item.assigneeId) patch.assigneeId = d.assigneeId;
  return patch;
}

function useAssigneeOptions(current: number | null) {
  const users = useUsers();
  return [
    { value: UNASSIGNED, label: '未指派', leading: <Avatar size="xs" tooltip={false} /> },
    ...(users.data ?? [])
      .filter((u) => u.isActive || u.id === current)
      .map((u) => ({
        value: u.id,
        label: u.displayName,
        leading: <Avatar user={u} size="xs" tooltip={false} />,
      })),
  ];
}

/** 編輯（回報者本人或管理者）/ 唯讀查看（其他人） */
function EditForm({
  item,
  readOnly,
  onClose,
  onDelete,
  onConvert,
}: {
  item: FeedbackItem;
  readOnly: boolean;
  onClose: () => void;
  onDelete: () => void;
  onConvert: (() => void) | null;
}) {
  const [draft, setDraft] = useState(() => toDraft(item));
  const update = useUpdateFeedback();
  const usersById = useUsersById();
  const patch = diff(item, draft);
  const dirty = !readOnly && Object.keys(patch).length > 0;
  const titleError = draft.title.trim() ? undefined : '請輸入標題';
  const reporter =
    item.reporterName ?? (item.reporterId != null ? usersById.get(item.reporterId)?.displayName : undefined);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const assigneeOptions = useAssigneeOptions(item.assigneeId);

  const save = () => {
    if (!dirty || titleError) return;
    update.mutate({ id: item.id, ...patch }, { onSuccess: onClose });
  };
  const noun = FEEDBACK_KIND_LABELS[item.kind];

  return (
    <Dialog
      open
      size="md"
      dirty={dirty}
      onClose={onClose}
      title={readOnly ? noun : `編輯${noun}`}
      actions={
        <>
          <div className="fb-dialog-meta">
            {!readOnly && (
              <Button variant="ghost" size="sm" className="fb-danger-text" onClick={onDelete}>
                刪除
              </Button>
            )}
            <span className="fb-dialog-footer-info">
              回報者 {reporter ?? '—'} · <UpdatedAt at={item.updatedAt} by={item.updatedBy} prefix="更新於" />
            </span>
          </div>
          {onConvert && (
            <Button variant="secondary" onClick={onConvert}>
              轉成任務…
            </Button>
          )}
          {readOnly ? (
            <Button variant="primary" onClick={onClose}>
              完成
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={onClose}>
                取消
              </Button>
              <Button
                variant="primary"
                disabled={!dirty || !!titleError}
                loading={update.isPending}
                onClick={save}
              >
                儲存
              </Button>
            </>
          )}
        </>
      }
    >
      <form
        className="fb-form"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {update.isError && <Alert tone="danger">{errorMessage(update.error)}</Alert>}
        {readOnly && <p className="fb-readonly-note">只有回報者本人或管理者可以修改這則回報。</p>}
        <div className="ui-field">
          <span className="ui-label">類型</span>
          <KindSegmented<FeedbackKind>
            label="類型"
            value={draft.kind}
            options={(['problem', 'feedback'] as const).map((k) => ({
              value: k,
              label: FEEDBACK_KIND_LABELS[k],
            }))}
            onChange={(k) => !readOnly && set('kind', k)}
          />
        </div>
        <Field label="標題" error={readOnly ? undefined : titleError}>
          <Input
            value={draft.title}
            readOnly={readOnly}
            onChange={(e) => set('title', e.target.value)}
            data-autofocus
          />
        </Field>
        <Field label="內容">
          <Textarea
            rows={6}
            value={draft.body}
            readOnly={readOnly}
            onChange={(e) => set('body', e.target.value)}
          />
        </Field>
        <div className="fb-form-row">
          <Field label="負責人">
            <Select<number>
              options={assigneeOptions}
              value={draft.assigneeId ?? UNASSIGNED}
              disabled={readOnly}
              onChange={(v) => set('assigneeId', v === UNASSIGNED ? null : v)}
            />
          </Field>
          <div className="ui-field">
            <span className="ui-label">狀態</span>
            <span>
              <Badge tone={STATUS_TONE[item.status]}>{FEEDBACK_STATUS_LABELS[item.status]}</Badge>
            </span>
          </div>
        </div>
        {item.taskId != null && (
          <div className="ui-field">
            <span className="ui-label">轉成的任務</span>
            {item.taskDeleted ? (
              <span className="fb-readonly-note">任務已被刪除，可以重新轉成任務</span>
            ) : (
              <span>
                <Button
                  variant="ghost"
                  size="sm"
                  icon="listCheck"
                  onClick={() => {
                    onClose();
                    openTask(item.taskId!);
                  }}
                >
                  {item.taskTitle}
                </Button>
              </span>
            )}
          </div>
        )}
        {item.scheduledDate && (
          <p className="fb-readonly-note">
            原排程 {formatShortYmd(item.scheduledDate, todayString())}
            （排程已移到任務月曆；{item.taskId == null ? '轉成任務時會預填為到期日' : '已轉成任務'}）
          </p>
        )}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

/** 轉成任務：標題、描述（帶入回報內容與回報人）、專案、負責人、到期日 */
function ConvertForm({ item, onClose }: { item: FeedbackItem; onClose: () => void }) {
  const usersById = useUsersById();
  const projects = useProjects();
  const convert = useConvertFeedback();
  const reporter =
    item.reporterName ?? (item.reporterId != null ? usersById.get(item.reporterId)?.displayName : undefined);
  const activeProjects = (projects.data ?? []).filter((p) => !p.isArchived);
  const [title, setTitle] = useState(item.title);
  const [description, setDescription] = useState(() => convertDescription(item, reporter));
  const [projectId, setProjectId] = useState<number | null>(null);
  const [assigneeId, setAssigneeId] = useState<number | null>(item.assigneeId);
  const [dueDate, setDueDate] = useState(item.scheduledDate ?? '');
  const assigneeOptions = useAssigneeOptions(item.assigneeId);
  const project = projectId ?? activeProjects[0]?.id ?? null;
  const titleError = title.trim() ? undefined : '請輸入標題';

  const submit = () => {
    if (titleError || convert.isPending) return;
    convert.mutate(
      {
        id: item.id,
        title: title.trim(),
        description,
        ...(project != null ? { projectId: project } : {}),
        assigneeId,
        dueDate: dueDate || null,
      },
      {
        onSuccess: ({ task }) => {
          onClose();
          notifySuccess(`已轉成任務『${task.title}』`);
        },
      },
    );
  };

  return (
    <Dialog
      open
      size="md"
      onClose={onClose}
      title="轉成任務"
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button variant="primary" disabled={!!titleError} loading={convert.isPending} onClick={submit}>
            建立任務
          </Button>
        </>
      }
    >
      <form
        className="fb-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {convert.isError && <Alert tone="danger">{errorMessage(convert.error)}</Alert>}
        <p className="fb-convert-source">
          來源：{FEEDBACK_KIND_LABELS[item.kind]}「{item.title}」· 回報人 {reporter ?? '—'}
          。建立後這則回報會標記為「已轉任務」並連到新任務。
        </p>
        <Field label="任務標題" error={titleError}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} data-autofocus />
        </Field>
        <Field label="描述">
          <Textarea rows={5} value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="fb-form-row">
          <Field label="專案">
            <Select<number>
              options={activeProjects.map((p) => ({ value: p.id, label: p.name }))}
              value={project}
              onChange={setProjectId}
            />
          </Field>
          <Field label="負責人">
            <Select<number>
              options={assigneeOptions}
              value={assigneeId ?? UNASSIGNED}
              onChange={(v) => setAssigneeId(v === UNASSIGNED ? null : v)}
            />
          </Field>
        </div>
        <Field label="到期日">
          <DateInput value={dueDate} onChange={setDueDate} />
        </Field>
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}

function DeleteConfirm({
  item,
  onClose,
  onDeleted,
}: {
  item: FeedbackItem;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const del = useDeleteFeedback();
  const noun = FEEDBACK_KIND_LABELS[item.kind];
  return (
    <Dialog
      open
      role="alertdialog"
      onClose={onClose}
      title={`刪除這則${noun}？`}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            取消
          </Button>
          <Button
            variant="danger"
            loading={del.isPending}
            data-autofocus
            onClick={() => del.mutate(item.id, { onSuccess: onDeleted })}
          >
            刪除
          </Button>
        </>
      }
    >
      {del.isError && <Alert tone="danger">{errorMessage(del.error)}</Alert>}
      <p className="fb-confirm-text">
        「{item.title}」將被刪除，此動作無法復原。{item.taskId != null && '轉出的任務不受影響。'}
      </p>
    </Dialog>
  );
}

export type DialogState =
  | { type: 'edit'; id: number }
  | { type: 'delete'; id: number; from?: 'edit' }
  | { type: 'convert'; id: number }
  | null;

/** 依目前 dialog 狀態渲染對應的 Dialog（項目以 id 從最新資料取出，避免顯示過期內容） */
export function FeedbackDialogs({
  state,
  items,
  onChange,
  isMine,
  mayConvert,
}: {
  state: DialogState;
  items: FeedbackItem[];
  onChange: (s: DialogState) => void;
  isMine: (item: FeedbackItem) => boolean;
  mayConvert: (item: FeedbackItem) => boolean;
}) {
  if (!state) return null;
  const item = items.find((i) => i.id === state.id);
  if (!item) return null;
  const close = () => onChange(null);
  switch (state.type) {
    case 'edit':
      return (
        <EditForm
          key={item.id}
          item={item}
          readOnly={!isMine(item)}
          onClose={close}
          onDelete={() => onChange({ type: 'delete', id: item.id, from: 'edit' })}
          onConvert={mayConvert(item) ? () => onChange({ type: 'convert', id: item.id }) : null}
        />
      );
    case 'delete':
      return (
        <DeleteConfirm
          item={item}
          onClose={() => onChange(state.from === 'edit' ? { type: 'edit', id: item.id } : null)}
          onDeleted={close}
        />
      );
    case 'convert':
      return <ConvertForm key={item.id} item={item} onClose={close} />;
  }
}
