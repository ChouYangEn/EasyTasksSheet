import { useMemo, type ReactNode } from 'react';
import type { InboxItem } from '../../../shared/notifications.ts';
import type { Task } from '../../../shared/tasks.ts';
import { formatDateTime, formatRelative } from '../../lib/format.ts';
import { openTask } from '../../lib/openTask.ts';
import { Avatar, Button, ErrorState, StatusBadge, Tooltip } from '../../ui/index.ts';
import { useNow } from '../presence/usePresence.ts';
import { useAwaitingReply, useDismissAwaiting, usePins } from './api.ts';
import { PinButton } from './PinButton.tsx';
import { SectionCard, SkeletonRows } from './TaskSections.tsx';

/** 小卡片裡的說明文字（空的時候） */
function Hint({ children }: { children: ReactNode }) {
  return <p className="mw-hint">{children}</p>;
}

/* ── 等我回覆 ─────────────────────── */

function AwaitingRow({
  item,
  now,
  onDismiss,
}: {
  item: InboxItem;
  now: number;
  onDismiss: (item: InboxItem) => void;
}) {
  const who = item.actorName ?? '有人';
  return (
    <li className="mw-reply" data-task-id={item.taskId}>
      <button
        type="button"
        className="mw-reply-main"
        aria-label={`${who} 在「${item.taskTitle}」提到你，開啟任務`}
        onClick={() => item.taskId != null && openTask(item.taskId)}
      >
        <Avatar userId={item.actorId} size="xs" tooltip={false} />
        <span className="mw-reply-text">
          <span className="mw-reply-line">
            <strong>{who}</strong> 在「{item.taskTitle}」提到你
          </span>
          {item.excerpt && <span className="mw-reply-excerpt">{item.excerpt}</span>}
          <time
            className="mw-reply-time"
            dateTime={new Date(item.createdAt).toISOString()}
            title={formatDateTime(item.createdAt)}
          >
            {formatRelative(item.createdAt, now)}
          </time>
        </span>
      </button>
      <Tooltip content="不用回覆了（標為已讀）">
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          icon="check"
          className="mw-reply-dismiss"
          aria-label={`不用回覆了，標為已讀：${item.taskTitle}`}
          onClick={() => onDismiss(item)}
        />
      </Tooltip>
    </li>
  );
}

/**
 * 「等我回覆」：別人在討論中 @ 我、而我還沒回的任務（只有自己的頁面有這張卡）。
 * 點一則開啟任務（討論在詳情裡），回覆之後自動從這裡消失；也可以按 ✓ 表示不用回覆。
 */
export function AwaitingReplyCard() {
  const q = useAwaitingReply(true);
  const dismiss = useDismissAwaiting();
  const now = useNow();

  let body: ReactNode;
  if (q.isError) body = <ErrorState error={q.error} onRetry={q.refetch} />;
  else if (q.isLoading) body = <SkeletonRows n={2} />;
  else if (q.items.length === 0)
    body = <Hint>沒有等你回覆的討論。有人在任務的討論裡 @ 你時，會列在這裡。</Hint>;
  else
    body = (
      <ul className="mw-side-list" aria-label="等我回覆">
        {q.items.map((it) => (
          <AwaitingRow key={it.id} item={it} now={now} onDismiss={dismiss} />
        ))}
      </ul>
    );

  return (
    <SectionCard
      id="mw-awaiting-title"
      title="等我回覆"
      count={q.isLoading || q.isError ? null : q.items.length}
      className="mw-side-card"
    >
      {body}
    </SectionCard>
  );
}

/* ── 我標記的 ─────────────────────── */

function PinnedRow({ task }: { task: Task }) {
  return (
    <li className="mw-pinrow" data-task-id={task.id}>
      <button
        type="button"
        className="mw-pinrow-main"
        aria-label={`開啟任務：${task.title}`}
        onClick={() => openTask(task.id)}
      >
        <span className="mw-pinrow-title">{task.title}</span>
        <StatusBadge statusId={task.statusId} />
      </button>
      <span className="mw-pin">
        <PinButton taskId={task.id} size="sm" />
      </span>
    </li>
  );
}

/** 「我標記的」：用書籤標記的任務（依標記時間新→舊）；檢視其他成員時顯示對方標記的 */
export function PinnedCard({
  userId,
  text,
}: {
  userId: number;
  text: { title: string; empty: string; emptyDesc?: string };
}) {
  const q = usePins(userId);
  const rows = useMemo(() => q.data?.map((p) => p.task), [q.data]);

  let body: ReactNode;
  if (!rows && q.isError) body = <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  else if (!rows) body = <SkeletonRows n={2} />;
  else if (rows.length === 0)
    body = (
      <Hint>
        {text.empty}
        {text.emptyDesc ? `。${text.emptyDesc}` : ''}
      </Hint>
    );
  else
    body = (
      <ul className="mw-side-list" aria-label={text.title}>
        {rows.map((t) => (
          <PinnedRow key={t.id} task={t} />
        ))}
      </ul>
    );

  return (
    <SectionCard
      id="mw-pinned-title"
      title={text.title}
      count={rows ? rows.length : null}
      className="mw-side-card"
    >
      {body}
    </SectionCard>
  );
}
