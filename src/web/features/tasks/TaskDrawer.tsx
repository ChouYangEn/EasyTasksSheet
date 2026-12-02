import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { Task } from '../../../shared/tasks.ts';
import { ApiError } from '../../lib/api.ts';
import { useCurrentUser } from '../../lib/auth.ts';
import { useCan } from '../../lib/permissions.ts';
import { statusStyle, statusTone } from '../../lib/colors.ts';
import { useProperties, useStatuses, useTask, useUsersById } from '../../lib/hooks.ts';
import { fxAttr, motionMs, prefersReducedMotion, useItemFx, type ItemFx } from '../../lib/motion.ts';
import { closeTask, readTaskParam } from '../../lib/openTask.ts';
import { noticeText, useRemoteTaskChanges } from '../../lib/remoteNotice.ts';
import { isEditableTarget } from '../../lib/shortcuts.ts';
import { readStorage, useIsMobile, writeStorage } from '../../lib/storage.ts';
import { notifySuccess, quoteName, truncate } from '../../lib/toast.ts';
import { useTaskFilters } from '../../lib/useTaskFilters.ts';
import {
  Alert,
  Avatar,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Icon,
  Input,
  Menu,
  Skeleton,
  Textarea,
  UpdatedAt,
} from '../../ui/index.ts';
import { TaskHistorySection } from '../audit/TaskHistorySection.tsx';
import { PinButton } from '../personal/PinButton.tsx';
import { useTaskDependencies } from '../delay-link/api.ts';
import { DependenciesSection } from '../delay-link/DependenciesSection.tsx';
import { useTaskAutomations } from '../automations/api.ts';
import { TaskAutomationsSection } from '../automations/TaskAutomationsSection.tsx';
import { lastAutomation } from '../automations/model.ts';
import { TaskPresenceHint } from '../presence/TaskPresence.tsx';
import { SourceReportLink } from '../feedback/SourceReportLink.tsx';
import { reportEditing } from '../../lib/presence.ts';
import { useDeleteTaskOptimistic, useOptimisticUpdate } from './data.ts';
import { DrawerActiveContext, useDrawerActive } from './drawerActive.ts';
import { backTargetFor, consumeTitleFocus, goBackFrom } from './drawerNav.ts';
import { DuplicateDialog } from './DuplicateDialog.tsx';
import { RelatedTasks } from './RelatedTasks.tsx';
import { DescriptionLockBanner, DescriptionLockButton } from './DescriptionLock.tsx';
import { loadDraft, safeLocalStorage } from './discussionModel.ts';
import { DiscussionSection } from './DiscussionSection.tsx';
import {
  MORE_PROPS_KEY,
  morePropsSummary,
  pinAfterToggle,
  sectionOpen,
  sectionPinKey,
  type DrawerSectionName,
} from './drawerSections.ts';
import { EditableField, type EditState } from './EditableField.tsx';
import type { FieldCol } from './fields.tsx';
import { useFieldCommit } from './useFieldCommit.ts';
import { Checklist } from './Checklist.tsx';
import { applicableProperties, propertyColumn } from './model.ts';
import { Popover } from './Popover.tsx';
import { NewPropertyForm } from './PropertyPanel.tsx';
import { useTaskRelations } from './relationData.ts';
import './tasks.css';
import './mobile.css';
import { withBase } from '../../lib/base.ts';

/**
 * 插槽：任務詳情抽屜（T1 升級為可編輯）。
 * 由網址 `?task=<id>` 驅動（以 openTask(id) 開啟）；由 AppShell 全域掛載，任何頁面皆可開啟。
 * 關閉：✕、Esc（編輯中的 Esc 優先取消編輯）、移除 ?task 或瀏覽器上一頁。
 * 手機（< 768px，docs/design/ui-b-p4.md §4）：佔滿整個螢幕，左上角「‹ 返回」取代 ✕，狀態是一排大按鈕；
 * 內部區塊的順序與展開規則和桌面版相同。
 */
export function TaskDrawer() {
  const [sp] = useSearchParams();
  const id = readTaskParam(sp);
  // 關閉時保留最後一個面板播放離場動畫（reduced motion 時直接移除）
  const [lastId, setLastId] = useState(id);
  const [closing, setClosing] = useState<number | null>(null);
  if (id !== lastId) {
    setLastId(id);
    setClosing(id == null && lastId != null && !prefersReducedMotion() ? lastId : null);
  }
  useEffect(() => {
    if (closing == null) return;
    const t = window.setTimeout(() => setClosing(null), motionMs('--duration-exit'));
    return () => window.clearTimeout(t);
  }, [closing]);
  if (id != null) return <TaskDrawerPanel key={id} id={id} />;
  if (closing != null) return <TaskDrawerPanel key={closing} id={closing} leaving />;
  return null;
}

/** 屬性區固定顯示的三列（最常改的）；其餘收進「更多屬性」（docs/design/ui-b-p3.md） */
const PRIMARY_FIELDS: FieldCol[] = [
  { key: 'assignee', label: '負責人', kind: 'assignee' },
  { key: 'dueDate', label: '到期日', kind: 'dueDate' },
  { key: 'project', label: '專案', kind: 'project' },
];
const MORE_FIELDS: FieldCol[] = [
  { key: 'priority', label: '優先度', kind: 'priority' },
  { key: 'startDate', label: '開始日', kind: 'startDate' },
  { key: 'estimateHours', label: '預估工時', kind: 'estimate' },
  { key: 'progress', label: '進度', kind: 'progress' },
];
const TITLE: FieldCol = { key: 'title', label: '標題', kind: 'title' };
const STATUS: FieldCol = { key: 'status', label: '狀態', kind: 'status' };

function TaskDrawerPanel({ id, leaving = false }: { id: number; leaving?: boolean }) {
  const del = useDeleteTaskOptimistic();
  // 刪除送出起（成功後清單列離場動畫、關閉、抽屜離場期間）不再抓取 / 重抓本任務的詳情與子資源：
  // 任務已不存在，任何重抓（SSE、視窗 focus、其他 invalidate）都只會得到 404。刪除失敗時恢復
  const active = !leaving && !del.isPending && !del.isSuccess;
  const query = useTask(id, { enabled: active });
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const mobile = useIsMobile();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [backTo] = useState(() => backTargetFor(id));
  const usersById = useUsersById();
  const properties = useProperties().data;
  // 自動化造成的變更沒有操作者（actorId = null）：最後一次更新是自動化時顯示規則名稱（docs/design/automations.md）
  const autoName = query.data ? lastAutomation(query.data) : null;
  const nameOf = (uid: number | null) =>
    (uid != null ? usersById.get(uid)?.displayName : autoName ? `自動化「${autoName}」` : undefined) ??
    '其他成員';
  const remote = useRemoteTaskChanges(id, query.data, { properties, nameOf });

  useEffect(() => {
    // 複製任務後切換過來：聚焦標題（資料已預先放入快取）；否則聚焦關閉鈕
    if (consumeTitleFocus(id)) {
      const raf = requestAnimationFrame(() => {
        const title = document.querySelector<HTMLElement>('.task-drawer .tl-drawer-title-field');
        (title ?? closeRef.current)?.focus();
      });
      return () => cancelAnimationFrame(raf);
    }
    closeRef.current?.focus();
  }, [id]);

  const hasTask = !!query.data;
  useEffect(() => {
    if (leaving || !hasTask) return;
    // D：在抽屜內（非輸入框、無對話框）開啟複製任務對話框
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'd' && e.key !== 'D') return;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (isEditableTarget(e.target) || document.querySelector('dialog[open]')) return;
      const panel = document.querySelector('.task-drawer:not([data-leaving])');
      if (!panel?.contains(e.target as Node)) return;
      e.preventDefault();
      setDuplicating(true);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [leaving, hasTask]);

  useEffect(() => {
    if (leaving) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'F6') {
        // 非 modal 時在清單與 Drawer 間切換 focus
        const panel = document.querySelector('.task-drawer');
        if (panel?.contains(e.target as Node)) {
          const cell = document.querySelector<HTMLElement>('[role="grid"] [data-nav][tabindex="0"]');
          if (cell) {
            e.preventDefault();
            cell.focus();
          }
        }
        return;
      }
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (isEditableTarget(e.target)) return;
      if (document.querySelector('dialog[open]')) return;
      e.preventDefault();
      closeTask();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [leaving]);

  const notFound = query.error instanceof ApiError && query.error.status === 404;
  const deletedByOther = remote.deletedBy !== undefined;
  const task = deletedByOther ? undefined : query.data;

  let body: ReactNode;
  if (deletedByOther)
    body = (
      <EmptyState
        title={`此任務已被 ${nameOf(remote.deletedBy ?? null)} 刪除`}
        action={
          <Button variant="secondary" onClick={closeTask}>
            關閉
          </Button>
        }
      />
    );
  else if (query.isPending) body = <DrawerSkeleton />;
  else if (notFound)
    body = (
      <EmptyState
        title="此任務不存在或已被刪除"
        action={
          <Button variant="secondary" onClick={closeTask}>
            關閉
          </Button>
        }
      />
    );
  else if (query.isError && !task)
    body = <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  else if (task) body = <TaskDetail task={task} titleId={titleId} />;

  return (
    <DrawerActiveContext.Provider value={active}>
      <div className="task-drawer-backdrop" onClick={closeTask} aria-hidden="true" />
      <aside
        className="task-drawer"
        data-leaving={leaving || undefined}
        inert={leaving || undefined}
        aria-hidden={leaving || undefined}
        role="dialog"
        aria-modal="false"
        aria-labelledby={task ? titleId : undefined}
        aria-label={task ? undefined : '任務詳情'}
        tabIndex={-1}
        style={{ outline: 'none' }}
      >
        <div className="task-drawer-head">
          {mobile && (
            // 手機：左上角一律是「返回」。從相關任務跳過來的回到上一個任務，否則關閉詳情回到原本的頁面
            <Button
              ref={closeRef}
              variant="ghost"
              icon="chevronLeft"
              className="td-back"
              data-testid="drawer-back"
              aria-label={backTo ? `返回「${backTo.title}」` : '返回'}
              onClick={() => (backTo ? goBackFrom(id) : closeTask())}
            >
              返回
            </Button>
          )}
          {backTo && !mobile && (
            <Button
              variant="ghost"
              size="sm"
              className="tr-back"
              onClick={() => goBackFrom(id)}
              aria-label={`返回「${backTo.title}」`}
              title={`返回「${backTo.title}」`}
            >
              ← 返回 {truncate(backTo.title, 8)}
            </Button>
          )}
          <span className="task-drawer-id">#{id}</span>
          {task && <PinButton taskId={task.id} size="sm" />}
          {task && (
            <Menu
              align="end"
              width={180}
              label="更多動作"
              trigger={(p) => (
                <Button {...p} variant="ghost" size="sm" iconOnly icon="menu" aria-label="更多動作" />
              )}
              items={[
                { key: 'duplicate', label: '複製任務（D）', onSelect: () => setDuplicating(true) },
                {
                  key: 'copy',
                  label: '複製連結',
                  onSelect: () =>
                    void navigator.clipboard
                      ?.writeText(`${window.location.origin}${withBase('/tasks/list')}?task=${task.id}`)
                      .catch(() => undefined),
                },
                { key: 'sep', separator: true },
                { key: 'delete', label: '刪除任務', danger: true, onSelect: () => setConfirmDelete(true) },
              ]}
            />
          )}
          {!mobile && (
            <Button
              ref={closeRef}
              variant="ghost"
              size="sm"
              iconOnly
              icon="x"
              aria-label="關閉任務詳情"
              onClick={closeTask}
            />
          )}
        </div>
        {task && remote.notice && (
          <div className="rt-notice tl-rt-notice">
            <Alert tone="info" onClose={remote.dismiss}>
              {remote.notice.actorIds[0] != null && (
                <Avatar userId={remote.notice.actorIds[0]} size="xs" tooltip={false} />
              )}
              <span>{noticeText(remote.notice, nameOf)}</span>
            </Alert>
          </div>
        )}
        {task && !leaving && <TaskPresenceHint taskId={task.id} />}
        <div className="task-drawer-body scroll-soft">{body}</div>
        {task && (
          <div className="task-drawer-foot tl-drawer-foot">
            <UpdatedAt at={task.createdAt} by={task.createdBy} prefix="建立於" />
            <UpdatedAt
              at={task.updatedAt}
              by={autoName ? `自動化「${autoName}」` : task.updatedBy}
              prefix="更新於"
            />
            {autoName && (
              <span className="auto-mark" data-testid="auto-updated">
                <Icon name="zap" size={12} />
                自動化
              </span>
            )}
          </div>
        )}
        {task && !leaving && <DrawerDiscussion task={task} />}
      </aside>
      <Dialog
        open={confirmDelete && !!task}
        onClose={() => setConfirmDelete(false)}
        role="alertdialog"
        title={`刪除任務「${task?.title ?? ''}」？`}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirmDelete(false)} data-autofocus>
              取消
            </Button>
            <Button
              variant="danger"
              loading={del.isPending}
              onClick={() =>
                task &&
                del.mutate(task.id, {
                  onSuccess: () => {
                    setConfirmDelete(false);
                    closeTask();
                    notifySuccess(`已刪除${quoteName(task.title)}`);
                  },
                })
              }
            >
              刪除
            </Button>
          </>
        }
      >
        <p className="m-0">刪除後將從所有檢視中移除。</p>
      </Dialog>
      {task && <DuplicateDialog task={task} open={duplicating} onClose={() => setDuplicating(false)} />}
    </DrawerActiveContext.Provider>
  );
}

function FieldRow({ label, fx, children }: { label: string; fx?: ItemFx; children: ReactNode }) {
  return (
    <div className="task-field tl-drawer-field" {...fxAttr(fx)}>
      <span className="task-field-label">{label}</span>
      {children}
    </div>
  );
}

/**
 * 手機的狀態列：每個狀態一顆大按鈕，點一下就改好（開詳情一次、改狀態一次，共兩次點擊）。
 * 狀態多到一排放不下時自動折成兩排。寫入與桌面版的狀態欄位相同（useFieldCommit：樂觀更新、可復原）。
 */
function StatusSegment({ task }: { task: Task }) {
  const statuses = [...(useStatuses().data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
  const commit = useFieldCommit();
  return (
    <div className="td-status-seg" role="group" aria-label="狀態" data-testid="drawer-status-seg">
      {statuses.map((s) => (
        <button
          key={s.id}
          type="button"
          className="td-status-btn"
          style={statusStyle(statusTone(s))}
          aria-pressed={s.id === task.statusId}
          disabled={task.id < 0}
          onClick={() => {
            if (s.id !== task.statusId) void commit(task, STATUS, s.id);
          }}
        >
          <span className="ui-dot" />
          <span className="td-status-name">{s.name}</span>
        </button>
      ))}
    </div>
  );
}

function TaskDetail({ task, titleId }: { task: Task; titleId: string }) {
  const mobile = useIsMobile();
  const [editing, setEditing] = useState<{ key: string; state: EditState } | null>(null);
  const properties = useProperties().data;
  const usersById = useUsersById();
  const { filters } = useTaskFilters();
  const [addAnchor, setAddAnchor] = useState<HTMLElement | null>(null);
  const [moreProps, setMoreProps] = useState(() => readStorage(MORE_PROPS_KEY) === '1');
  const morePropsId = useId();
  const custom = applicableProperties(properties ?? [], task.projectId).map(propertyColumn);
  // 收合時的一行摘要：只列有填值的屬性，沒有任何值時改列裡面有哪些欄位
  const summary = morePropsSummary(task, custom, { userName: (uid) => usersById.get(uid)?.displayName });
  // 他人變更的欄位值播更新高亮（lib/remoteNotice.ts）
  const fxMap = useItemFx();
  const fieldFx = (key: string) => fxMap.get(`taskfield:${task.id}:${key}`);
  // 「更多屬性」收合時，裡面的欄位被別人改了：高亮那一列摘要
  const morePropsFx = moreProps
    ? undefined
    : [...MORE_FIELDS, ...custom].map((f) => fieldFx(f.key)).find(Boolean);

  const field = (col: FieldCol, className = '', ariaLabel: string | null = col.label) => (
    <EditableField
      task={task}
      col={col}
      mode="drawer"
      tabIndex={0}
      aria-label={ariaLabel ?? undefined}
      className={`tl-drawer-value ${className}`}
      edit={editing?.key === col.key ? editing.state : null}
      onEditChange={(next) => setEditing(next ? { key: col.key, state: next } : null)}
    />
  );
  const row = (f: FieldCol) => (
    <FieldRow key={f.key} label={f.label} fx={fieldFx(f.key)}>
      {field(f)}
    </FieldRow>
  );

  return (
    <>
      {/* 標題欄不設 aria-label，讓 Drawer 的名稱即為任務標題 */}
      <h2 id={titleId} className="task-drawer-title tl-drawer-title" {...fxAttr(fieldFx('title'))}>
        {field(TITLE, 'tl-drawer-title-field', null)}
      </h2>
      <div {...fxAttr(fieldFx('status'))}>
        {mobile ? <StatusSegment task={task} /> : field(STATUS, 'tl-drawer-status')}
      </div>
      <SourceReportLink taskId={task.id} />
      <div className="task-drawer-section td-props" style={{ marginTop: 16 }}>
        {PRIMARY_FIELDS.map(row)}
        <button
          type="button"
          className="td-toggle"
          aria-expanded={moreProps}
          aria-controls={morePropsId}
          data-testid="drawer-more-props"
          {...fxAttr(morePropsFx)}
          onClick={() => {
            const next = !moreProps;
            setMoreProps(next);
            writeStorage(MORE_PROPS_KEY, next ? '1' : null);
            if (!next) {
              setEditing(null);
              setAddAnchor(null);
            }
          }}
        >
          <Icon name="chevronRight" className="td-chevron" />
          <span className="td-toggle-name">更多屬性</span>
          {!moreProps &&
            (summary.length > 0 ? (
              <span className="td-summary" data-testid="drawer-more-props-summary">
                {summary.join(' · ')}
              </span>
            ) : (
              <span className="td-summary td-summary--hint">優先度、開始日、預估工時、進度、自訂欄位</span>
            ))}
        </button>
        {moreProps && (
          <div id={morePropsId} className="td-more-props">
            {MORE_FIELDS.map(row)}
            <div className="td-subtitle">自訂欄位</div>
            {custom.length === 0 && <div className="tl-empty tl-drawer-none">尚未建立自訂欄位</div>}
            {custom.map(row)}
            <Button
              variant="ghost"
              size="sm"
              icon="plus"
              className="tl-drawer-add"
              onClick={(e) => setAddAnchor(addAnchor ? null : e.currentTarget)}
            >
              新增欄位
            </Button>
            {addAnchor && (
              <Popover anchor={addAnchor} onClose={() => setAddAnchor(null)} width={300} label="新增欄位">
                <NewPropertyForm
                  scopeProjectId={filters.project.length === 1 ? filters.project[0]! : null}
                  onDone={() => setAddAnchor(null)}
                />
              </Popover>
            )}
          </div>
        )}
      </div>
      <Description task={task} fx={fieldFx('description')} />
      <Checklist taskId={task.id} />
      <MoreSections task={task} />
    </>
  );
}

/**
 * 「更多」：少用的區塊（依賴、相關任務、自動化、活動歷史）預設各收成一列。
 * 有內容的區塊自動展開並在標題顯示數量，所以有依賴 / 自動化的任務不會漏看。
 *
 * 數量沿用各區塊自己的查詢（同一個查詢鍵，react-query 會合併成一次請求，展開時不會再抓一次）：
 * 查詢鍵都在 lib/sync.ts 的 isTaskDetailOf 範圍內，並受 useDrawerActive() 控制（刪除任務後不重抓）。
 * 活動歷史不需要數量，維持「展開才查詢」（TaskHistorySection 自己處理）。
 */
function MoreSections({ task }: { task: Task }) {
  const active = useDrawerActive();
  const deps = useTaskDependencies(task.id, active).data;
  const relations = useTaskRelations(task.id, active).data;
  const autos = useTaskAutomations(task.id, active).data;
  return (
    <div className="task-drawer-section td-more" role="group" aria-label="更多">
      <div className="td-more-title">更多</div>
      <MoreSection name="deps" title="依賴" count={deps && deps.blockedBy.length + deps.blocks.length}>
        <DependenciesSection task={task} />
      </MoreSection>
      <MoreSection name="relations" title="相關任務" count={relations?.length}>
        <RelatedTasks task={task} />
      </MoreSection>
      <MoreSection
        name="automations"
        title="自動化"
        count={autos && autos.rules.length + autos.related.length}
      >
        <TaskAutomationsSection task={task} />
      </MoreSection>
      <TaskHistorySection taskId={task.id} />
    </div>
  );
}

/** 「更多」裡的一個可收合區塊；children 只在展開時掛載（規則見 drawerSections.ts 的 sectionOpen） */
function MoreSection({
  name,
  title,
  count,
  children,
}: {
  name: DrawerSectionName;
  title: string;
  /** 內容筆數；undefined＝還在載入 */
  count: number | undefined;
  children: ReactNode;
}) {
  const [pinned] = useState(() => readStorage(sectionPinKey(name)) === '1');
  const [override, setOverride] = useState<boolean | null>(null);
  // 這次開抽屜期間曾經有內容：清空後（例如移除最後一筆）仍保持展開，不打斷區塊內進行中的操作
  const [hadContent, setHadContent] = useState(false);
  if (!hadContent && (count ?? 0) > 0) setHadContent(true);
  const bodyId = useId();
  const open = sectionOpen(override, count, pinned, hadContent);
  return (
    <div
      className="td-sec"
      data-open={open || undefined}
      data-count={count}
      data-testid={`drawer-sec-${name}`}
    >
      <button
        type="button"
        className="td-toggle"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => {
          const next = !open;
          setOverride(next);
          const pin = pinAfterToggle(count, next);
          if (pin != null) writeStorage(sectionPinKey(name), pin ? '1' : null);
        }}
      >
        <Icon name="chevronRight" className="td-chevron" />
        <span className="td-toggle-name">{title}</span>
        {!!count && (
          <span className="td-count" data-testid="drawer-sec-count">
            {count}
          </span>
        )}
      </button>
      {open && (
        <div id={bodyId} className="td-sec-body">
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * 抽屜最下方的討論區：還沒有留言時只佔一列輸入框，聚焦後才換成完整的討論區（輸入框自動取得焦點）。
 * 有留言、或這個任務有沒送出的草稿時，直接顯示完整的討論區。
 * 一列的狀態不掛載 DiscussionSection，所以也不會查詢討論串（留言數來自任務詳情的 commentCount）。
 */
function DrawerDiscussion({ task }: { task: Task }) {
  const canWrite = useCan('comments.write');
  const meId = useCurrentUser()?.id ?? null;
  // 一旦顯示完整討論區就不再縮回去（避免送出第一則、或留言被刪光時整塊重掛）
  const [full, setFull] = useState(
    () => task.commentCount !== 0 || !!loadDraft(safeLocalStorage(), meId, task.id),
  );
  const [focusOnOpen, setFocusOnOpen] = useState(false);
  if (!full && task.commentCount !== 0) setFull(true);

  if (full)
    return (
      // data-fresh：從一列展開、還沒有留言時，一開始就用「還沒有討論」的高度（tasks.css）
      <div className="td-disc-full" data-fresh={task.commentCount === 0 || undefined}>
        <DiscussionSection task={task} startOpen={focusOnOpen} />
      </div>
    );
  return (
    <section className="td-disc-row" aria-label="討論" data-testid="drawer-disc-row">
      {canWrite ? (
        <Input
          wrapperClassName="td-disc-row-input"
          placeholder="寫下想法、疑問或筆記…"
          aria-label="討論區訊息"
          onFocus={() => {
            setFocusOnOpen(true);
            setFull(true);
          }}
        />
      ) : (
        <span className="td-disc-row-none">還沒有討論</span>
      )}
    </section>
  );
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/** 描述：失焦或 Ctrl+Enter 儲存；關閉 / 切換任務前先送出未存內容 */
function Description({ task, fx }: { task: Task; fx?: ItemFx }) {
  const update = useOptimisticUpdate();
  const me = useCurrentUser();
  // 描述鎖定（DescriptionLock.tsx）：鎖定中且沒有 tasks.lock 時唯讀（仍可選取複製）
  const canLock = useCan('tasks.lock');
  const readOnly = !!task.descriptionLocked && !canLock;
  const [draft, setDraft] = useState(task.description);
  const [base, setBase] = useState(task.description);
  const [focused, setFocused] = useState(false);
  const [state, setState] = useState<SaveState>('idle');
  const ref = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ draft, base, id: task.id, readOnly });
  useEffect(() => {
    latest.current = { draft, base, id: task.id, readOnly };
  });

  // 他人修改（輪詢）：未在編輯且無未存內容時同步；被鎖定成唯讀時捨棄未存內容
  if (task.description !== base && !focused && draft === base && state !== 'saving') {
    setBase(task.description);
    setDraft(task.description);
  } else if (readOnly && draft !== task.description && state !== 'saving') {
    setBase(task.description);
    setDraft(task.description);
  }

  const save = () => {
    if (draft === base || readOnly) return;
    const value = draft;
    setState('saving');
    update.mutate(
      { id: task.id, patch: { description: value }, userId: me?.id },
      {
        onSuccess: () => {
          setBase(value);
          setState('saved');
        },
        onError: () => setState('error'),
      },
    );
  };

  // 在線感知：描述輸入中回報 editing，失焦即回 viewing
  useEffect(() => (focused && !readOnly ? reportEditing(task.id) : undefined), [focused, readOnly, task.id]);

  // 卸載（關閉 Drawer / 切換任務）時送出未存內容
  const mutate = update.mutate;
  useEffect(
    () => () => {
      const { draft: d, base: b, id, readOnly: ro } = latest.current;
      if (d !== b && !ro) mutate({ id, patch: { description: d } });
    },
    [mutate],
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(96, el.scrollHeight)}px`;
  }, [draft]);

  return (
    <div className="task-drawer-section" {...fxAttr(fx)}>
      <div className="tl-section-title">
        <span className="lock-toggle">
          描述
          <DescriptionLockButton task={task} />
        </span>
        <span className="tl-save-state" aria-live="polite">
          {state === 'saving' && '儲存中…'}
          {state === 'saved' && '已儲存'}
          {state === 'error' && (
            <span className="tl-danger-text">
              儲存失敗 ·{' '}
              <button type="button" className="tl-linkbtn" onClick={save}>
                重試
              </button>
            </span>
          )}
        </span>
      </div>
      <DescriptionLockBanner task={task} />
      <Textarea
        ref={ref}
        value={draft}
        readOnly={readOnly}
        placeholder={readOnly ? '（沒有描述）' : '加入描述…'}
        aria-label="描述"
        className="tl-desc"
        onFocus={() => setFocused(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setFocused(false);
          save();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            save();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

function DrawerSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="載入中">
      <Skeleton height={24} width="70%" />
      <Skeleton height={22} width={72} />
      <div className="mt-4 flex flex-col gap-4">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} height={14} width={`${50 + ((i * 13) % 40)}%`} />
        ))}
      </div>
    </div>
  );
}
