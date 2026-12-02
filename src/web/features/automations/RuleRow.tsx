import { useState } from 'react';
import type { AutomationRule, AutomationRun } from '../../../shared/automations.ts';
import { formatDateTime, formatRelative } from '../../lib/format.ts';
import { openTask } from '../../lib/openTask.ts';
import { notifySuccess, quoteName } from '../../lib/toast.ts';
import { Badge, Button, Dialog, EmptyState, ErrorState, Menu, Skeleton, Tooltip } from '../../ui/index.ts';
import type { Lookups } from './actions.ts';
import { useDeleteRule, useRuleRuns, useUpdateRule } from './api.ts';
import { hasDeletedTask, ruleSentence, RUN_STATUS_LABELS, RUN_STATUS_TONES } from './model.ts';
import { RuleEditorDialog } from './RuleEditorDialog.tsx';

/**
 * 一條規則：名稱、整句說明、啟用開關、最後一次執行結果；選單有編輯 / 執行紀錄 / 刪除。
 * 任務詳情與「自動化」頁共用。viewerTaskId：從哪個任務看（該任務稱為「本任務」）。
 */
export function RuleRow({
  rule,
  lk,
  viewerTaskId,
  canEdit,
  showOwner = false,
  showCreator = false,
}: {
  rule: AutomationRule;
  lk: Lookups;
  viewerTaskId: number | null;
  canEdit: boolean;
  /** 顯示「屬於『某任務』」並可點開該任務（自動化頁、其他任務的規則） */
  showOwner?: boolean;
  /** 顯示建立者（自動化頁的全域規則：成員只能改自己建立的） */
  showCreator?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [showRuns, setShowRuns] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const update = useUpdateRule();
  const del = useDeleteRule();
  const broken = hasDeletedTask(rule);

  const toggle = () =>
    update.mutate(
      { id: rule.id, patch: { enabled: !rule.enabled } },
      {
        onSuccess: (r) =>
          notifySuccess(r.enabled ? `已啟用${quoteName(r.name)}` : `已停用${quoteName(r.name)}`),
      },
    );

  return (
    <li
      className={`auto-rule${rule.enabled ? '' : ' is-disabled'}`}
      data-testid="auto-rule"
      data-rule-id={rule.id}
    >
      <div className="auto-rule-main">
        <div className="auto-rule-name">
          <span className="auto-rule-title">{rule.name}</span>
          {!rule.enabled && <Badge tone="neutral">已停用</Badge>}
          {broken && (
            <Tooltip content="規則提到的任務已被刪除，相關動作會失敗或不會觸發">
              <span tabIndex={0}>
                <Badge tone="warning">任務已刪除</Badge>
              </span>
            </Tooltip>
          )}
        </div>
        <p className="auto-rule-sentence">{ruleSentence(rule, lk, viewerTaskId)}</p>
        <div className="auto-rule-meta">
          {showCreator && (
            <span data-testid="auto-rule-creator">
              建立者 {rule.createdBy != null ? lk.userName(rule.createdBy) : '（已刪除的成員）'}
            </span>
          )}
          {showOwner && rule.taskId != null && (
            <span>
              屬於{' '}
              <button type="button" className="auto-linkbtn" onClick={() => openTask(rule.taskId!)}>
                {lk.taskTitle(rule.taskId)}
              </button>
            </span>
          )}
          {rule.lastRunAt != null && rule.lastRunStatus ? (
            <button type="button" className="auto-linkbtn auto-last-run" onClick={() => setShowRuns(true)}>
              <Badge tone={RUN_STATUS_TONES[rule.lastRunStatus]} dot>
                {RUN_STATUS_LABELS[rule.lastRunStatus]}
              </Badge>
              <span>上次執行 {formatRelative(rule.lastRunAt)}</span>
            </button>
          ) : (
            <span>尚未執行過</span>
          )}
        </div>
      </div>
      <div className="auto-rule-actions">
        {canEdit && (
          <Button
            variant="secondary"
            size="sm"
            loading={update.isPending}
            onClick={toggle}
            aria-pressed={rule.enabled}
          >
            {rule.enabled ? '停用' : '啟用'}
          </Button>
        )}
        <Menu
          align="end"
          width={160}
          label="規則動作"
          trigger={(p) => (
            <Button
              {...p}
              variant="ghost"
              size="sm"
              iconOnly
              icon="more"
              aria-label={`「${rule.name}」的動作`}
            />
          )}
          items={[
            { key: 'runs', label: '執行紀錄', onSelect: () => setShowRuns(true) },
            ...(canEdit
              ? [
                  { key: 'edit', label: '編輯', onSelect: () => setEditing(true) },
                  { key: 'sep', separator: true as const },
                  { key: 'delete', label: '刪除', danger: true, onSelect: () => setConfirmDelete(true) },
                ]
              : []),
          ]}
        />
      </div>
      <RuleEditorDialog open={editing} onClose={() => setEditing(false)} scope={rule.scope} rule={rule} />
      <RunsDialog open={showRuns} onClose={() => setShowRuns(false)} rule={rule} />
      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        role="alertdialog"
        title={`刪除規則「${rule.name}」？`}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)} data-autofocus>
              取消
            </Button>
            <Button
              variant="danger"
              loading={del.isPending}
              // mutateAsync().then：刪除後這一列隨規則清單重抓而卸載；用 mutate 的呼叫層回呼時，
              // 只要卸載比刪除的回應早（即時同步先到、或回應較慢），回呼就不會執行，「已刪除」提示會不見
              // （同 delay-link/DependenciesSection.tsx 的做法）。失敗由全域 toast 提示。
              onClick={() =>
                void del
                  .mutateAsync(rule.id)
                  .then(() => {
                    setConfirmDelete(false);
                    notifySuccess(`已刪除${quoteName(rule.name)}`);
                  })
                  .catch(() => undefined)
              }
            >
              刪除
            </Button>
          </>
        }
      >
        <p className="m-0">刪除後不會再自動執行，執行紀錄也會一併刪除。已經做過的改動不受影響。</p>
      </Dialog>
    </li>
  );
}

function RunsDialog({ open, onClose, rule }: { open: boolean; onClose: () => void; rule: AutomationRule }) {
  return (
    <Dialog open={open} onClose={onClose} title={`執行紀錄：${rule.name}`} size="md">
      {open && <RuleRuns ruleId={rule.id} onNavigate={onClose} />}
    </Dialog>
  );
}

function RuleRuns({ ruleId, onNavigate }: { ruleId: number; onNavigate: () => void }) {
  const q = useRuleRuns(ruleId);
  if (q.isPending)
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label="載入中">
        <Skeleton height={14} width="70%" />
        <Skeleton height={14} width="50%" />
      </div>
    );
  if (q.isError) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (q.data.length === 0)
    return (
      <EmptyState icon="clock" title="還沒有執行過" description="符合條件的事情發生時，這裡會記下結果。" />
    );
  return <RunList runs={q.data} onNavigate={onNavigate} />;
}

/** 執行紀錄清單（新到舊）：結果、時間、觸發事件、結果或失敗原因 */
export function RunList({
  runs,
  showRule = false,
  onNavigate,
}: {
  runs: AutomationRun[];
  showRule?: boolean;
  /** 點任務開啟詳情前呼叫（例如先關閉對話框） */
  onNavigate?: () => void;
}) {
  return (
    <ol className="auto-runs" aria-label="執行紀錄">
      {runs.map((r) => (
        <li key={r.id} className="auto-run" data-testid="auto-run">
          <div className="auto-run-head">
            <Badge tone={RUN_STATUS_TONES[r.status]} dot>
              {RUN_STATUS_LABELS[r.status]}
            </Badge>
            {showRule && r.ruleName && <span className="auto-run-rule">{r.ruleName}</span>}
            <Tooltip content={formatDateTime(r.ts)}>
              <time className="auto-muted" dateTime={new Date(r.ts).toISOString()} tabIndex={0}>
                {formatRelative(r.ts)}
              </time>
            </Tooltip>
            {r.depth > 0 && <span className="auto-muted">（由其他規則連鎖觸發）</span>}
          </div>
          <div className="auto-run-event">
            {r.taskId != null ? (
              <button
                type="button"
                className="auto-linkbtn"
                onClick={() => {
                  onNavigate?.();
                  openTask(r.taskId!);
                }}
              >
                {r.event}
              </button>
            ) : (
              r.event
            )}
          </div>
          {r.message && (
            <div className={`auto-run-msg${r.status === 'failed' ? ' is-failed' : ''}`}>{r.message}</div>
          )}
        </li>
      ))}
    </ol>
  );
}
