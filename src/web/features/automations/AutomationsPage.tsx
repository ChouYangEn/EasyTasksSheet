import { useState, type ReactNode } from 'react';
import type { AutomationRule } from '../../../shared/automations.ts';
import { useCurrentUser } from '../../lib/auth.ts';
import { formatDateTime, formatRelative } from '../../lib/format.ts';
import { useCan } from '../../lib/permissions.ts';
import { notifySuccess } from '../../lib/toast.ts';
import { Button, EmptyState, ErrorState, Icon, Skeleton, Tooltip } from '../../ui/index.ts';
import { useAutomationRules, useAutomationSchedule, useRecentRuns, useScanNow } from './api.ts';
import { canEditGlobalRule, isScheduledTrigger } from './model.ts';
import { RuleEditorDialog } from './RuleEditorDialog.tsx';
import { RuleRow, RunList } from './RuleRow.tsx';
import { mergeRefs, useLookups } from './useLookups.ts';
import '../admin/admin.css';
import './automations.css';

/**
 * 「自動化」頁（/automations；docs/design/automations.md §5.2）：
 * 全域規則（automations.manage 可新增並管理自己建立的；automations.manage_all 可管理全部）、各任務的規則一覽、
 * 日期觸發的排程（每天幾點檢查、立即檢查）、最近執行紀錄。讀取全員可。
 */
export function AutomationsPage() {
  const q = useAutomationRules('all');
  const canManage = useCan('automations.manage');
  const canManageAll = useCan('automations.manage_all');
  const canEditTasks = useCan('tasks.edit');
  const me = useCurrentUser();
  const [creating, setCreating] = useState(false);
  const rules = q.data ?? [];
  const lk = useLookups(mergeRefs(rules));
  const global = rules.filter((r) => r.scope === 'global');
  const local = rules.filter((r) => r.scope === 'task');
  const hasScheduled = rules.some((r) => isScheduledTrigger(r.trigger.type));
  const canAdd = canManage && canEditTasks;

  let body;
  if (q.isPending) body = <ListSkeleton />;
  else if (q.isError && !q.data) body = <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  else
    body = (
      <>
        <section className="auto-page-section" aria-labelledby="auto-global-title">
          <div className="auto-page-head">
            <h2 id="auto-global-title" className="auto-page-title">
              全域規則
            </h2>
            <span className="auto-muted">任何任務發生這件事都會檢查</span>
            {canAdd && (
              <Button
                // 還沒有規則時，主要按鈕是下面空畫面的「新增規則」，這顆退為次要
                variant={global.length === 0 ? 'secondary' : 'primary'}
                size="sm"
                icon="plus"
                className="auto-page-add"
                onClick={() => setCreating(true)}
              >
                新增全域規則
              </Button>
            )}
          </div>
          {hasScheduled && <ScheduleBar canScan={canManageAll && canEditTasks} />}
          <RuleList
            rules={global}
            lk={lk}
            canEdit={(r) =>
              canEditTasks &&
              canEditGlobalRule(r, me?.id ?? null, { manage: canManage, manageAll: canManageAll })
            }
            showCreator
            empty={
              <div className="adm-card auto-card" data-testid="auto-global-empty">
                <EmptyState
                  icon="zap"
                  title="還沒有全域規則"
                  description={
                    canAdd
                      ? '例如：「任何任務變成完成時，在討論區留言通知」「任務到期前 1 天且未完成，就通知負責人」。'
                      : '有人建立規則後會列在這裡。'
                  }
                  action={
                    canAdd ? (
                      <Button variant="primary" icon="plus" onClick={() => setCreating(true)}>
                        新增規則
                      </Button>
                    ) : undefined
                  }
                />
              </div>
            }
          />
        </section>
        <section className="auto-page-section" aria-labelledby="auto-local-title">
          <div className="auto-page-head">
            <h2 id="auto-local-title" className="auto-page-title">
              單一任務的規則
            </h2>
            <span className="auto-muted">在任務詳情的「自動化」區新增</span>
          </div>
          <RuleList
            rules={local}
            lk={lk}
            canEdit={() => canEditTasks}
            showOwner
            empty={
              <p className="auto-muted auto-empty">
                還沒有任務設定自動化。打開任務詳情，在「自動化」區按「當其他任務完成時，自動完成本任務」就能建立。
              </p>
            }
          />
        </section>
        <RecentRuns />
      </>
    );

  return (
    <div className="adm-page auto-page">
      <p className="auto-intro">
        <Icon name="zap" size={16} />
        <span>
          當某件事發生時，自動做另一件事。由自動化做的改動，在任務的活動歷史與討論區都會標示「自動化」。
        </span>
      </p>
      {body}
      <RuleEditorDialog open={creating} onClose={() => setCreating(false)} scope="global" />
    </div>
  );
}

function RuleList({
  rules,
  lk,
  canEdit,
  showOwner = false,
  showCreator = false,
  empty,
}: {
  rules: AutomationRule[];
  lk: ReturnType<typeof useLookups>;
  canEdit: (rule: AutomationRule) => boolean;
  showOwner?: boolean;
  showCreator?: boolean;
  empty: ReactNode;
}) {
  if (rules.length === 0) return empty;
  return (
    <ul className="auto-rules adm-card auto-card">
      {rules.map((r) => (
        <RuleRow
          key={r.id}
          rule={r}
          lk={lk}
          viewerTaskId={null}
          canEdit={canEdit(r)}
          showOwner={showOwner}
          showCreator={showCreator}
        />
      ))}
    </ul>
  );
}

/** 日期觸發（到期 / 逾期 / 開始日）的排程：每天幾點檢查、上次檢查；管理者可「立即檢查」 */
function ScheduleBar({ canScan }: { canScan: boolean }) {
  const s = useAutomationSchedule().data;
  const scan = useScanNow();
  return (
    <div className="auto-schedule-bar" data-testid="auto-schedule-bar">
      <Icon name="clock" size={14} />
      <span>
        到期、逾期、開始日的規則{s ? `每天 ${s.time} ` : '每天固定時間'}檢查一次
        {s && !s.enabled && '（伺服器未啟用排程）'}
      </span>
      {s?.lastScanAt != null && (
        <Tooltip content={formatDateTime(s.lastScanAt)}>
          <span tabIndex={0}>上次檢查 {formatRelative(s.lastScanAt)}</span>
        </Tooltip>
      )}
      {canScan && (
        <Button
          variant="secondary"
          size="sm"
          loading={scan.isPending}
          onClick={() =>
            scan.mutate(undefined, {
              onSuccess: (r) =>
                notifySuccess(r.fired ? `已檢查，觸發了 ${r.fired} 次` : '已檢查，沒有需要觸發的任務'),
            })
          }
        >
          立即檢查
        </Button>
      )}
    </div>
  );
}

function RecentRuns() {
  const q = useRecentRuns();
  return (
    <section className="auto-page-section" aria-labelledby="auto-runs-title">
      <div className="auto-page-head">
        <h2 id="auto-runs-title" className="auto-page-title">
          最近執行紀錄
        </h2>
        <span className="auto-muted">每條規則保留最近 50 次</span>
      </div>
      {q.isPending ? (
        <ListSkeleton />
      ) : q.isError && !q.data ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <EmptyState
          icon="clock"
          title="還沒有執行紀錄"
          description="規則被觸發後，結果（成功、失敗原因、略過原因）會列在這裡。"
        />
      ) : (
        <div className="adm-card auto-card">
          <RunList runs={q.data} showRule />
        </div>
      )}
    </section>
  );
}

function ListSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="載入中">
      <Skeleton height={16} width="60%" />
      <Skeleton height={16} width="45%" />
    </div>
  );
}
