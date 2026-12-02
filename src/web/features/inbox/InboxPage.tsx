import { useInboxSummary } from './api.ts';
import { InboxPanel } from './InboxBell.tsx';
import './inbox.css';

const noop = () => {};

/**
 * 通知頁（/inbox，側欄「我的 › 通知」）：與頂欄鈴鐺同一份通知清單的整頁版
 * （docs/design/ui-b-p5.md §1.2、docs/design/notifications.md §15）。
 * 點一則會把同一任務的未讀標為已讀並打開任務；清單留在原頁，方便一則一則處理。
 */
export function InboxPage() {
  const unread = useInboxSummary().data?.unread ?? 0;
  return (
    <div className="ib-page">
      <p className="ib-page-sub">有人指派任務給你、@ 你，或你相關的任務有新留言、快到期時，會出現在這裡。</p>
      <InboxPanel page unread={unread} onClose={noop} />
    </div>
  );
}
