import { Link } from 'react-router';
import { FEEDBACK_KIND_LABELS } from '../../../shared/feedback.ts';
import { Icon } from '../../ui/index.ts';
import { useDrawerActive } from '../tasks/drawerActive.ts';
import { useFeedbackForTask } from './api.ts';

/**
 * 任務詳情抽屜：「來自回報箱：『X』· 回報人」（docs/design/report-box.md）。
 * 由回報轉成的任務才顯示；連到回報箱並開啟該則回報。抽屜非使用中時不查詢（避免刪除後重抓）。
 */
export function SourceReportLink({ taskId }: { taskId: number }) {
  const q = useFeedbackForTask(taskId, useDrawerActive());
  const item = q.data?.[0];
  if (!item) return null;
  return (
    <div className="fb-source" data-testid="task-source-report">
      <Icon name="chat" size={14} />
      <span>來自回報箱：</span>
      <Link to={`/feedback?report=${item.id}`} className="fb-source-link">
        {FEEDBACK_KIND_LABELS[item.kind]}「{item.title}」
      </Link>
      <span className="fb-source-meta">· 回報人 {item.reporterName ?? '—'}</span>
    </div>
  );
}
