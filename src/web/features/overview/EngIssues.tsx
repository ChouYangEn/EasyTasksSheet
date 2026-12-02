import { Link } from 'react-router';
import { useUsersById } from '../../lib/hooks.ts';
import { Avatar, Badge, Skeleton, UpdatedAt } from '../../ui/index.ts';
import { useIssues } from '../eng/api.ts';
import { issueHref, statusView } from '../eng/model.ts';
import { useStatusList } from '../eng/statusHooks.ts';
import { overviewIssues } from './engIssues.ts';

/**
 * 總覽「工程問題」區塊（docs/design/gantt-overview.md §B6）：未結案數 + 最近更新的幾筆。
 * 資料沿用工程追蹤的 GET /api/eng/issues（['eng','issues']，SSE 的 repo 變更會一併失效重抓）；
 * 工程追蹤頁全員可看，這裡也是。0 筆時只顯示一行；載入失敗時不顯示（不影響總覽其他內容）。
 */
export function EngIssuesSection() {
  const issues = useIssues();
  const statuses = useStatusList('issue');
  const byId = useUsersById();

  if (issues.isError && !issues.data) return null;
  const data = issues.data ? overviewIssues(issues.data.issues, statuses) : null;

  if (data && data.openCount === 0) {
    return (
      <p className="ov-eng-empty" data-testid="ov-eng-empty">
        <span className="ov-eng-empty-title">工程問題</span>
        <span>目前沒有未結案的問題</span>
        <Link to="/eng" className="ov-link">
          查看全部 →
        </Link>
      </p>
    );
  }

  return (
    <section className="ov-section" aria-labelledby="ov-eng-title" data-testid="ov-eng">
      <div className="ov-section-head">
        <h2 className="ov-section-title" id="ov-eng-title">
          工程問題
          {data && <span className="ov-section-count">（未結案 {data.openCount}）</span>}
        </h2>
        <Link to="/eng" className="ov-link">
          查看全部 →
        </Link>
      </div>
      <div className="ov-card ov-eng-card">
        {!data ? (
          <div className="ov-eng-skeleton" aria-busy="true" aria-label="載入中">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} height={14} width={`${50 + i * 15}%`} />
            ))}
          </div>
        ) : (
          <ul className="ov-eng-list">
            {data.items.map((issue) => {
              const s = statusView(statuses, 'issue', issue.status);
              const assignee = issue.assigneeId != null ? byId.get(issue.assigneeId) : undefined;
              return (
                <li key={issue.id} className="ov-eng-row" data-testid="ov-eng-row">
                  <Badge tone={s.color} dot>
                    {s.label}
                  </Badge>
                  <Link to={issueHref(issue.id)} className="ov-eng-title" title={issue.title}>
                    {issue.title}
                  </Link>
                  {issue.project && <span className="ov-eng-project">{issue.project}</span>}
                  <span className="ov-eng-owner">
                    <Avatar user={assignee ?? null} size="xs" tooltip={false} />
                    <span className="ov-eng-owner-name">{assignee?.displayName ?? '未指派'}</span>
                  </span>
                  <UpdatedAt at={issue.updatedAt} by={issue.updatedBy} className="ov-eng-updated" />
                </li>
              );
            })}
          </ul>
        )}
        {data && data.openCount > data.items.length && (
          <Link to="/eng" className="ov-link ov-eng-more">
            另有 {data.openCount - data.items.length} 筆未結案 →
          </Link>
        )}
      </div>
    </section>
  );
}
