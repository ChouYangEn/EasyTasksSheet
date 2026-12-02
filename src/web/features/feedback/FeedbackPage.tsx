import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { errorMessage } from '../../lib/api.ts';
import { useCurrentUser } from '../../lib/auth.ts';
import { useCan } from '../../lib/permissions.ts';
import { isEditableTarget } from '../../lib/shortcuts.ts';
import { Alert, Button } from '../../ui/index.ts';
import { FeedbackActionsContext, type FeedbackActions } from './actions.ts';
import { useFeedbackItems, useUpdateFeedback, type FeedbackPatch } from './api.ts';
import { FeedbackDialogs, type DialogState } from './FeedbackDialogs.tsx';
import { FeedbackList } from './FeedbackList.tsx';
import {
  applyFilters,
  canConvert,
  canModify,
  readFilters,
  writeFilters,
  type FeedbackFilters,
} from './model.ts';
import './feedback.css';

type WriteError = { message: string; retry?: () => void };

/**
 * 回報箱（/feedback；docs/design/report-box.md）：成員丟進來的問題回報與建議，
 * 管理者轉成任務或直接處理。篩選存在 URL。排程已移到任務月曆（/tasks/calendar）。
 */
export function FeedbackPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = useMemo(() => readFilters(searchParams), [searchParams]);
  const query = useFeedbackItems();
  const update = useUpdateFeedback();
  const all = useMemo(() => query.data ?? [], [query.data]);
  const visible = useMemo(() => applyFilters(all, filters), [all, filters]);
  const me = useCurrentUser();
  const canManage = useCan('feedback.manage');
  const canEditTasks = useCan('tasks.edit');
  const mayConvertAny = canManage && canEditTasks;

  const [dialog, setDialog] = useState<DialogState>(null);
  const [writeError, setWriteError] = useState<WriteError | null>(null);
  const newInputRef = useRef<HTMLInputElement>(null);

  // ?report=<id>（任務詳情「來自回報箱」的連結）：開啟該則回報；關閉對話框時移除參數
  const reportParam = searchParams.get('report');
  const reportId = reportParam ? Number(reportParam) : null;
  const shownDialog: DialogState =
    dialog ??
    (reportId != null && all.some((i) => i.id === reportId) ? { type: 'edit', id: reportId } : null);
  const changeDialog = (next: DialogState) => {
    setDialog(next);
    if (reportParam)
      setSearchParams(
        (prev) => {
          const sp = new URLSearchParams(prev);
          sp.delete('report');
          return sp;
        },
        { replace: true },
      );
  };

  const setFilters = (f: FeedbackFilters) =>
    setSearchParams(writeFilters(searchParams, f), { replace: true });
  const clearFilters = () => setFilters({ kind: null, status: [] });

  /** 送出 PATCH（樂觀更新）；失敗時已還原，於頁面頂部顯示提示與「重試」 */
  function patch(vars: FeedbackPatch, failMessage: string) {
    setWriteError(null);
    update.mutateAsync(vars).catch((err: unknown) =>
      setWriteError({
        message: `${failMessage}（${errorMessage(err)}）`,
        retry: () => patch(vars, failMessage),
      }),
    );
  }

  const actions: FeedbackActions = {
    edit: (item) => setDialog({ type: 'edit', id: item.id }),
    convert: (item) => setDialog({ type: 'convert', id: item.id }),
    toggleResolved: (item) =>
      patch({ id: item.id, resolved: item.status !== 'resolved' }, '狀態未儲存，已還原'),
    remove: (item) => setDialog({ type: 'delete', id: item.id }),
    meId: me?.id ?? null,
    canManage,
    mayConvert: mayConvertAny,
  };

  // C：聚焦新增列（focus 在輸入框或有 Dialog 開啟時不觸發）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key !== 'c' && e.key !== 'C') return;
      if (isEditableTarget(e.target) || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      newInputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <FeedbackActionsContext.Provider value={actions}>
      <div className="fb-page">
        <header className="fb-intro">
          <h1>回報箱</h1>
          <p>發現問題或有建議就丟進來；管理者會轉成任務或直接處理。</p>
        </header>
        {writeError && (
          <Alert
            tone="danger"
            onClose={() => setWriteError(null)}
            action={
              writeError.retry && (
                <Button variant="secondary" size="sm" onClick={writeError.retry}>
                  重試
                </Button>
              )
            }
          >
            {writeError.message}
          </Alert>
        )}
        <div className="fb-layout">
          <FeedbackList
            ref={newInputRef}
            items={visible}
            total={all.length}
            isLoading={query.isPending}
            error={query.isError && !query.data ? query.error : null}
            onRetry={() => void query.refetch()}
            filters={filters}
            onFiltersChange={setFilters}
            onClearFilters={clearFilters}
          />
        </div>
      </div>
      <FeedbackDialogs
        state={shownDialog}
        items={all}
        onChange={changeDialog}
        isMine={(item) => canModify(item, me?.id, canManage)}
        mayConvert={(item) => canConvert(item, mayConvertAny)}
      />
    </FeedbackActionsContext.Provider>
  );
}
