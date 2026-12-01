import { useMemo } from 'react';
import type { InsightsTask } from '../../../shared/insights.ts';
import { useCurrentUser } from '../../lib/auth.ts';
import { useCan } from '../../lib/permissions.ts';
import { EmptyState, ErrorState, Skeleton, UpdatedAt } from '../../ui/index.ts';
import { NoPermission } from '../admin/AdminUsersPage.tsx';
import { AttentionPanel } from './AttentionPanel.tsx';
import { useInsights } from './api.ts';
import { WorkloadTable } from './WorkloadTable.tsx';
import './insights.css';

const WEEKS = 6;

/**
 * 團隊排程（/insights，需 insights.view）：上半「需要留意」、下半「每人每週負載」。
 * 想看才來看的頁面，不發通知；列的是任務不是人（docs/design/admin-oversight.md §4.4）。
 */
export function InsightsPage() {
  const me = useCurrentUser();
  const allowed = useCan('insights.view');
  if (!me) return null;
  if (!allowed) return <NoPermission description="需要「團隊排程」權限，可請管理者在權限設定開啟" />;
  return <InsightsView />;
}

function InsightsView() {
  const query = useInsights(WEEKS);
  const data = query.data;
  const tasksById = useMemo(
    () => new Map<number, InsightsTask>((data?.tasks ?? []).map((t) => [t.id, t])),
    [data],
  );

  const head = (
    <div className="ins-head">
      <p className="ins-intro">需要處理的任務與每個人接下來幾週大概的量。數字都可以點進去看是哪些任務。</p>
      {data && query.dataUpdatedAt > 0 && (
        <UpdatedAt at={query.dataUpdatedAt} prefix="更新於" className="ins-updated" />
      )}
    </div>
  );

  if (query.isPending)
    return (
      <div className="ins-page" aria-busy="true">
        {head}
        <section className="ins-card" aria-label="需要留意（載入中）">
          <Skeleton height={180} />
        </section>
        <section className="ins-card" aria-label="每週負載（載入中）">
          <Skeleton height={220} />
        </section>
      </div>
    );
  if (query.isError && !data)
    return (
      <div className="ins-page">
        {head}
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </div>
    );

  const d = data!;
  const empty =
    d.tasks.length === 0 &&
    d.attention.every((g) => g.count === 0) &&
    d.workload.members.every((m) => m.unscheduled.count === 0 && m.weeks.every((c) => c.count === 0));
  return (
    <div className="ins-page">
      {head}
      {empty ? (
        <EmptyState
          icon="gantt"
          title="還沒有任務"
          description="新增任務並設定日期後，這裡會整理出需要留意的項目與每週負載"
        />
      ) : (
        <>
          <AttentionPanel data={d} tasksById={tasksById} />
          <WorkloadTable data={d} tasksById={tasksById} />
        </>
      )}
    </div>
  );
}
