import { useState } from 'react';
import { Link } from 'react-router';
import type { Task } from '../../../shared/tasks.ts';
import { errorMessage } from '../../lib/api.ts';
import { useStatuses } from '../../lib/hooks.ts';
import { useCan } from '../../lib/permissions.ts';
import { toast, truncate } from '../../lib/toast.ts';
import { Button, Icon, Skeleton } from '../../ui/index.ts';
import { useDrawerActive } from '../tasks/drawerActive.ts';
import { Popover } from '../tasks/Popover.tsx';
import { useCreateRule, useTaskAutomations } from './api.ts';
import { firstDoneStatusId, quickDoneRule } from './model.ts';
import { RuleEditorDialog } from './RuleEditorDialog.tsx';
import { RuleRow } from './RuleRow.tsx';
import { TaskPicker } from './TaskPicker.tsx';
import { mergeRefs, useLookups } from './useLookups.ts';
import './automations.css';

/**
 * 任務詳情的「自動化」區（docs/design/automations.md §5.1）：
 * - 一鍵：「當某任務完成時，完成本任務」（選任務即建立）
 * - 本任務的規則（啟用 / 停用、編輯、執行紀錄、刪除）
 * - 其他任務的規則中會牽動本任務的（唯讀，連到該任務）
 */
export function TaskAutomationsSection({ task }: { task: Task }) {
  const q = useTaskAutomations(task.id, useDrawerActive());
  const canEdit = useCan('tasks.edit');
  const statuses = useStatuses().data;
  const doneId = firstDoneStatusId(statuses);
  const [quickAnchor, setQuickAnchor] = useState<HTMLElement | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const rules = q.data?.rules ?? [];
  const related = q.data?.related ?? [];
  const lk = useLookups(mergeRefs([...rules, ...related]));

  return (
    <section
      className="task-drawer-section"
      aria-labelledby={`auto-title-${task.id}`}
      data-testid="auto-section"
    >
      <div className="tl-section-title">
        <span id={`auto-title-${task.id}`} className="auto-section-title">
          <Icon name="zap" size={14} />
          自動化
        </span>
        {canEdit && (
          <Button
            variant="ghost"
            size="sm"
            icon="plus"
            aria-label="新增自動化規則"
            onClick={() => setEditorOpen(true)}
          >
            新增
          </Button>
        )}
      </div>
      {q.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="載入自動化規則中">
          <Skeleton height={14} width="60%" />
        </div>
      ) : q.isError && !q.data ? (
        <div className="auto-muted" role="alert">
          無法載入自動化規則：{errorMessage(q.error)}{' '}
          <button type="button" className="auto-linkbtn" onClick={() => void q.refetch()}>
            重試
          </button>
        </div>
      ) : (
        <>
          {rules.length > 0 && (
            <ul className="auto-rules" aria-label="本任務的自動化規則">
              {rules.map((r) => (
                <RuleRow key={r.id} rule={r} lk={lk} viewerTaskId={task.id} canEdit={canEdit} />
              ))}
            </ul>
          )}
          {rules.length === 0 && !canEdit && <div className="auto-muted">本任務沒有自動化規則</div>}
          {canEdit && doneId != null && (
            <Button
              variant="secondary"
              size="sm"
              icon="zap"
              className="auto-quick"
              onClick={(e) => setQuickAnchor(quickAnchor ? null : e.currentTarget)}
            >
              當其他任務完成時，自動完成本任務
            </Button>
          )}
          {related.length > 0 && (
            <div className="auto-related">
              <div className="auto-subtitle">其他任務的規則也會牽動本任務</div>
              <ul className="auto-rules" aria-label="其他任務中與本任務有關的規則">
                {related.map((r) => (
                  <RuleRow key={r.id} rule={r} lk={lk} viewerTaskId={task.id} canEdit={false} showOwner />
                ))}
              </ul>
            </div>
          )}
          <Link className="auto-linkbtn auto-all-link" to="/automations">
            查看所有自動化（含全域規則）
          </Link>
        </>
      )}
      {quickAnchor && doneId != null && (
        <Popover
          anchor={quickAnchor}
          onClose={() => setQuickAnchor(null)}
          width={340}
          label="選擇要等待的任務"
        >
          <QuickDonePicker task={task} doneId={doneId} onDone={() => setQuickAnchor(null)} />
        </Popover>
      )}
      <RuleEditorDialog
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        scope="task"
        ownerTaskId={task.id}
      />
    </section>
  );
}

function QuickDonePicker({ task, doneId, onDone }: { task: Task; doneId: number; onDone: () => void }) {
  const create = useCreateRule();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="auto-quick-picker">
      <p className="auto-quick-help">選一個任務：它完成時，「{truncate(task.title, 20)}」會自動設為完成。</p>
      <TaskPicker
        label="等待完成的任務"
        value={null}
        exclude={[task.id]}
        autoFocus
        onChange={(watched) =>
          create.mutate(quickDoneRule(task.id, watched, doneId), {
            onSuccess: () => {
              toast({
                tone: 'success',
                title: '已建立自動化規則',
                description: `「${truncate(watched.title)}」完成時，本任務會自動完成`,
              });
              onDone();
            },
            onError: (err) => setError(errorMessage(err)),
          })
        }
      />
      {create.isPending && <div className="auto-muted">建立中…</div>}
      {error && (
        <div className="auto-error" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
