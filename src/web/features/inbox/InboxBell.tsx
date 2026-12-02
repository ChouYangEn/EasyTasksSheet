import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { InboxItem } from '../../../shared/notifications.ts';
import { formatDateTime, formatRelative } from '../../lib/format.ts';
import { openTask } from '../../lib/openTask.ts';
import { useMediaQuery } from '../../lib/storage.ts';
import { Button, ErrorState, Icon, Spinner } from '../../ui/index.ts';
import { Floating } from '../presence/Floating.tsx';
import { useNow } from '../presence/usePresence.ts';
import { useInboxList, useInboxSummary, useMarkInboxRead } from './api.ts';
import { useDesktopPopups } from './desktop.ts';
import { badgeText, bellLabel, countNote, eventIcon, flattenPages, idsToMarkOnOpen } from './model.ts';
import './inbox.css';

/**
 * 頂欄鈴鐺：未讀數＋通知清單（docs/design/notifications.md §15）。
 * 點一則：同一任務的未讀一併標為已讀、開啟任務抽屜；「全部標為已讀」；「載入更多」。
 * SSE 收到自己的 notification 流水時重抓（lib/sync.ts）；分頁在背景時可跳桌面通知（desktop.ts）。
 */
export function InboxBell() {
  const summary = useInboxSummary();
  const unread = summary.data?.unread ?? 0;
  const [open, setOpen] = useState(false);
  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  // 手機寬度：鈴鐺右邊還有使用者選單，面板改對齊整個頂欄的右緣，才不會超出畫面左側
  const narrow = useMediaQuery('(max-width: 767px)');
  useDesktopPopups(summary.data?.latestId);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!rootEl?.contains(t) && !panelRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
        rootEl?.querySelector<HTMLElement>('.ib-bell')?.focus();
      }
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, rootEl]);

  const badge = badgeText(unread);
  return (
    <div className="ib-root" ref={setRootEl}>
      <button
        type="button"
        className="ib-bell"
        aria-label={bellLabel(unread)}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        title={bellLabel(unread)}
        data-unread={unread > 0 || undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name="bell" size={18} />
        {badge && (
          <span className="ib-badge" data-testid="inbox-badge" aria-hidden="true">
            {badge}
          </span>
        )}
      </button>
      {open && (
        <Floating
          anchor={narrow ? (rootEl?.closest('header') ?? rootEl) : rootEl}
          className="ib-floating"
          floatingRef={panelRef}
        >
          <InboxPanel id={panelId} unread={unread} onClose={() => setOpen(false)} />
        </Floating>
      )}
    </div>
  );
}

/**
 * 通知清單本體。預設是鈴鐺底下的浮動面板（對話框、開啟時取得焦點）；
 * page = true 時是「通知」頁（/inbox，側欄入口）的整頁版：同一份內容，不搶焦點、不限高度。
 */
export function InboxPanel({
  id,
  unread,
  onClose,
  page = false,
}: {
  id?: string;
  unread: number;
  onClose: () => void;
  page?: boolean;
}) {
  const [unreadOnly, setUnreadOnly] = useState(false);
  const list = useInboxList(unreadOnly, true);
  const mark = useMarkInboxRead();
  const navigate = useNavigate();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!page) ref.current?.focus();
  }, [page]);

  const items = flattenPages(list.data?.pages);
  const now = useNow();

  const openItem = (item: InboxItem) => {
    const ids = idsToMarkOnOpen(items, item);
    if (ids.length) mark.mutate({ ids });
    onClose();
    if (item.taskId != null) openTask(item.taskId);
  };

  return (
    <div
      id={id}
      ref={ref}
      className={`ib-panel${page ? ' ib-panel--page' : ''}`}
      role={page ? 'region' : 'dialog'}
      // 整頁版叫「通知中心」：全站的 toast 區域已經是名為「通知」的 region
      aria-label={page ? '通知中心' : '通知'}
      tabIndex={page ? undefined : -1}
    >
      <div className="ib-head">
        {!page && <span className="ib-title">通知</span>}
        <div className="ib-tabs" role="radiogroup" aria-label="顯示">
          {[
            { v: false, label: '全部' },
            { v: true, label: `未讀${unread ? ` ${unread > 99 ? '99+' : unread}` : ''}` },
          ].map((t) => (
            <button
              key={String(t.v)}
              type="button"
              role="radio"
              aria-checked={unreadOnly === t.v}
              className="ib-tab"
              onClick={() => setUnreadOnly(t.v)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <Button
          size="sm"
          variant="ghost"
          icon="check"
          disabled={unread === 0}
          loading={mark.isPending && mark.variables && 'all' in mark.variables}
          onClick={() => mark.mutate({ all: true })}
        >
          全部標為已讀
        </Button>
      </div>
      <div className="ib-body">
        {list.isPending ? (
          <div className="ib-center">
            <Spinner />
          </div>
        ) : list.isError ? (
          <ErrorState error={list.error} title="無法載入通知" onRetry={() => void list.refetch()} />
        ) : items.length === 0 ? (
          <div className="ib-empty">
            <Icon name="bell" size={22} />
            <p>{unreadOnly ? '沒有未讀的通知' : '還沒有通知'}</p>
            <span>有人指派任務給你、@ 你，或你相關的任務有新留言時，會出現在這裡。</span>
          </div>
        ) : (
          <ul className="ib-list" aria-label="通知清單">
            {items.map((it) => {
              const note = countNote(it);
              return (
                <li key={it.id}>
                  <button
                    type="button"
                    className="ib-item"
                    data-unread={it.readAt == null || undefined}
                    data-event={it.event}
                    onClick={() => openItem(it)}
                  >
                    <span className="ib-item-icon" aria-hidden="true">
                      <Icon name={eventIcon(it.event)} size={15} />
                    </span>
                    <span className="ib-item-main">
                      <span className="ib-item-line">{it.line}</span>
                      <span className="ib-item-task">{it.taskTitle}</span>
                      {(it.excerpt || note) && (
                        <span className="ib-item-excerpt">
                          {[note, it.excerpt].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </span>
                    <span className="ib-item-side">
                      <time
                        dateTime={new Date(it.createdAt).toISOString()}
                        title={formatDateTime(it.createdAt)}
                      >
                        {formatRelative(it.createdAt, now)}
                      </time>
                      {it.readAt == null && <span className="ib-dot" aria-label="未讀" />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {list.hasNextPage && (
          <div className="ib-more">
            <Button
              size="sm"
              variant="secondary"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              載入更多
            </Button>
          </div>
        )}
      </div>
      <div className="ib-foot">
        <span>已讀的通知保留 90 天</span>
        <button
          type="button"
          className="ib-link"
          onClick={() => {
            onClose();
            void navigate('/settings#notifications');
          }}
        >
          通知設定
        </button>
      </div>
    </div>
  );
}
