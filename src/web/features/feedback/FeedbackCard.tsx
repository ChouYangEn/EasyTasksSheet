import type { KeyboardEvent } from 'react';
import { FEEDBACK_KIND_LABELS, type FeedbackItem } from '../../../shared/feedback.ts';
import { useUsersById } from '../../lib/hooks.ts';
import { openTask } from '../../lib/openTask.ts';
import { Avatar, Badge, Button, Icon, Menu, UpdatedAt } from '../../ui/index.ts';
import { monthDay } from '../calendar/dates.ts';
import { handleItemKey, itemMenu, kindTone, useFeedbackActions } from './actions.ts';
import { canModify } from './model.ts';

/** ⋯ 圖示（core Icon 無此圖形，於本 feature 內自備） */
export function MoreIcon() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
      <circle cx="5" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="19" cy="12" r="1.6" />
    </svg>
  );
}

/** 解決圈：一次點擊標記已解決 / 重新開啟（只有回報者本人或管理者可按） */
function ResolveToggle({ item, enabled }: { item: FeedbackItem; enabled: boolean }) {
  const actions = useFeedbackActions();
  const resolved = item.status === 'resolved';
  return (
    <button
      type="button"
      className="fb-resolve"
      data-resolved={resolved || undefined}
      disabled={!enabled}
      aria-label={resolved ? `重新開啟「${item.title}」` : `標記「${item.title}」為已解決`}
      title={enabled ? undefined : '只有回報者本人或管理者可以標記'}
      aria-pressed={resolved}
      onClick={(e) => {
        e.stopPropagation();
        actions.toggleResolved(item);
      }}
    >
      {resolved && <Icon name="check" size={12} strokeWidth={2.5} />}
    </button>
  );
}

/** 已轉任務：點擊開啟任務詳情；任務已刪除時只顯示文字 */
function TaskLink({ item }: { item: FeedbackItem }) {
  if (item.taskId == null) return null;
  if (item.taskDeleted)
    return (
      <span className="fb-card-task" data-deleted="" title="轉出的任務已被刪除，可以重新轉成任務">
        <span>任務已刪除</span>
      </span>
    );
  const id = item.taskId;
  return (
    <button
      type="button"
      className="fb-card-task"
      data-testid={`fb-task-link-${item.id}`}
      aria-label={`開啟任務「${item.taskTitle ?? ''}」`}
      onClick={(e) => {
        e.stopPropagation();
        openTask(id);
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <Icon name="listCheck" size={12} />
      <span>任務：{item.taskTitle}</span>
    </button>
  );
}

/** 回報卡：點擊開啟編輯（或唯讀查看）；已轉任務顯示任務連結；舊資料有排程日時顯示「原排程」 */
export function FeedbackCard({ item }: { item: FeedbackItem }) {
  const actions = useFeedbackActions();
  const usersById = useUsersById();
  const resolved = item.status === 'resolved';
  const mine = canModify(item, actions.meId, actions.canManage);
  const reporter =
    item.reporterName ?? (item.reporterId != null ? usersById.get(item.reporterId)?.displayName : undefined);
  const reporterUser = item.reporterId != null ? usersById.get(item.reporterId) : undefined;
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const cards = [...document.querySelectorAll<HTMLElement>('[data-fb-card]')];
      const i = cards.indexOf(e.currentTarget);
      cards[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && handleItemKey(e.key, item, actions)) e.preventDefault();
  };
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${FEEDBACK_KIND_LABELS[item.kind]}：${item.title}`}
      data-fb-card=""
      data-testid={`fb-card-${item.id}`}
      className="fb-card"
      data-resolved={resolved || undefined}
      onKeyDown={onKeyDown}
      onClick={() => actions.edit(item)}
    >
      <ResolveToggle item={item} enabled={mine} />
      <div className="fb-card-main">
        <div className="fb-card-title-row">
          <Badge tone={kindTone(item.kind)}>{FEEDBACK_KIND_LABELS[item.kind]}</Badge>
          <span className="fb-card-title">{item.title}</span>
        </div>
        <div className="fb-card-meta">
          <Avatar user={reporterUser} size="xs" tooltip={false} />
          <span className="fb-card-assignee">{reporter ?? '—'} 回報</span>
          <TaskLink item={item} />
          {item.scheduledDate && item.taskId == null && (
            <>
              <span aria-hidden="true">·</span>
              <span
                className="fb-card-legacy"
                title="排程已移到任務月曆；可以轉成任務並設定到期日"
                aria-label={`原排程 ${item.scheduledDate}`}
              >
                原排程 {monthDay(item.scheduledDate)}
              </span>
            </>
          )}
          <span aria-hidden="true">·</span>
          <span onClick={(e) => e.stopPropagation()}>
            <UpdatedAt at={item.updatedAt} by={item.updatedBy} />
          </span>
        </div>
      </div>
      <span
        className="fb-card-more"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <Menu
          align="end"
          label="項目動作"
          items={itemMenu(item, actions)}
          trigger={(props) => (
            <Button
              {...props}
              variant="ghost"
              size="sm"
              iconOnly
              icon={<MoreIcon />}
              aria-label={`「${item.title}」的更多動作`}
            />
          )}
        />
      </span>
    </div>
  );
}
