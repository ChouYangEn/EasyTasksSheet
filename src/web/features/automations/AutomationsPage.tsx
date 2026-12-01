import { useState } from 'react';
import type { AutomationRule } from '../../../shared/automations.ts';
import { useCan } from '../../lib/permissions.ts';
import { Button, EmptyState, ErrorState, Icon, Skeleton } from '../../ui/index.ts';
import { useAutomationRules, useRecentRuns } from './api.ts';
import { RuleEditorDialog } from './RuleEditorDialog.tsx';
import { RuleRow, RunList } from './RuleRow.tsx';
import { mergeRefs, useLookups } from './useLookups.ts';
import '../admin/admin.css';
import './automations.css';

/**
 * 「自動化」頁（/automations；docs/design/automations.md §5.2）：
 * 全域規則（需 automations.manage 才能新增 / 修改）、各任務的規則一覽、最近執行紀錄。讀取全員可。
 */
export function AutomationsPage() {
  const q = useAutomationRules('all');
  const canManage = useCan('automations.manage');
  const canEditTasks = useCan('tasks.edit');
  const [creating, setCreating] = useState(false);
  const rules = q.data ?? [];
  const lk = useLookups(mergeRefs(rules));
  const global = rules.filter((r) => r.scope === 'global');
  const local = rules.filter((r) => r.scope === 'task');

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
            {canManage && (
              <Button
                variant="primary"
                size="sm"
                icon="plus"
                className="auto-page-add"
                onClick={() => setCreating(true)}
              >
                新增全域規則
              </Button>
            )}
          </div>
          <RuleList
            rules={global}
            lk={lk}
            canEdit={canManage && canEditTasks}
            empty={
              canManage
                ? '還沒有全域規則。例如：「任何任務變成完成時，在討論區留言通知」。'
                : '還沒有全域規則（由管理者設定）。'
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
            canEdit={canEditTasks}
            showOwner
            empty="還沒有任務設定自動化。打開任務詳情，在「自動化」區按「當其他任務完成時，自動完成本任務」就能建立。"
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
  empty,
}: {
  rules: AutomationRule[];
  lk: ReturnType<typeof useLookups>;
  canEdit: boolean;
  showOwner?: boolean;
  empty: string;
}) {
  if (rules.length === 0) return <p className="auto-muted auto-empty">{empty}</p>;
  return (
    <ul className="auto-rules adm-card auto-card">
      {rules.map((r) => (
        <RuleRow key={r.id} rule={r} lk={lk} viewerTaskId={null} canEdit={canEdit} showOwner={showOwner} />
      ))}
    </ul>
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
