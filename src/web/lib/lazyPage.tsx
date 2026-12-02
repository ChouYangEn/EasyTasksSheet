/* eslint-disable react-refresh/only-export-components -- 這個檔只匯出工具函式（lazyPage / preloadLazyPages），裡面的元件不單獨匯出 */
import { Component, lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { Button, EmptyState, Skeleton } from '../ui/index.ts';

/*
 * 進入時才載入的頁面（docs/design/ui-b-p7.md）。
 * 管理頁、甘特圖、工程追蹤等不常用或較重的頁面不放進首頁那一包，點進去才下載。
 *
 * 載入失敗的常見原因是「網站剛更新過」：舊分頁還開著，要抓的檔案檔名已經換了（或網路中斷）。
 * 這時顯示一句說明與「重新整理」按鈕，不讓畫面空白。
 */

/** 頁面程式碼沒有載入成功（與頁面本身執行時出的錯分開，後者照舊往外丟） */
class PageLoadError extends Error {
  constructor(cause: unknown) {
    super('頁面載入失敗', { cause });
    this.name = 'PageLoadError';
  }
}

/** 載入中的佔位：沿用骨架樣式，高度固定避免內容跳動 */
function PageLoading() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="載入中" data-testid="page-loading">
      <Skeleton height={20} width="32%" />
      <Skeleton height={14} width="64%" />
      <Skeleton height={14} width="48%" />
      <Skeleton height={120} />
    </div>
  );
}

/** 頁面載入失敗時的畫面 */
function PageLoadFailed() {
  return (
    <div role="alert" data-testid="page-load-failed">
      <EmptyState
        icon="refresh"
        title="這個頁面沒有載入成功"
        description="網站可能剛更新過，或是網路暫時中斷。重新整理後就能繼續，已儲存的資料不受影響。"
        action={
          <Button variant="primary" icon="refresh" onClick={() => window.location.reload()}>
            重新整理
          </Button>
        }
      />
    </div>
  );
}

class PageLoadBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  override state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  override render() {
    const { error } = this.state;
    if (error == null) return this.props.children;
    // 不是「載入失敗」就不是這裡該處理的：照舊往外丟
    if (!(error instanceof PageLoadError)) throw error;
    return <PageLoadFailed />;
  }
}

/** 要在背景先抓好的頁面（見 preloadLazyPages） */
const preloaders: Array<() => Promise<unknown>> = [];

/**
 * 把「動態 import 的頁面」包成一般元件，路由直接當 element 用：
 *   const GanttPage = lazyPage(() => import('./features/gantt/GanttPage.tsx'), (m) => m.GanttPage);
 * 載入中顯示骨架；載入失敗顯示「重新整理」。
 * preload：開站後瀏覽器閒下來時先在背景抓好（一般成員常用的頁面），之後點進去不用等，
 * 網站更新後舊分頁也還能進這些頁面；管理頁不預抓。
 */
export function lazyPage<M>(
  load: () => Promise<M>,
  pick: (mod: M) => ComponentType,
  { preload = false }: { preload?: boolean } = {},
): ComponentType {
  // 同一頁只抓一次；失敗不留著（下次進頁面或重新整理時再試）
  let pending: Promise<M> | null = null;
  const loadOnce = () => {
    pending ??= load().catch((cause: unknown) => {
      pending = null;
      throw cause;
    });
    return pending;
  };
  if (preload) preloaders.push(loadOnce);

  const Page = lazy(() =>
    loadOnce().then(
      (mod) => ({ default: pick(mod) }),
      (cause: unknown) => {
        throw new PageLoadError(cause);
      },
    ),
  );
  function LazyPage() {
    return (
      <PageLoadBoundary>
        <Suspense fallback={<PageLoading />}>
          <Page />
        </Suspense>
      </PageLoadBoundary>
    );
  }
  return LazyPage;
}

type IdleWindow = Window & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
};

/**
 * 瀏覽器閒下來後，把標了 preload 的頁面一個一個在背景抓好（不影響首頁出現的速度）。
 * 使用者開了「節省流量」就不預抓；抓失敗不提示（真的點進去時才處理）。
 */
export function preloadLazyPages(): void {
  if (typeof window === 'undefined') return;
  const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  if (conn?.saveData) return;
  const queue = [...preloaders];
  const idle = (cb: () => void) => {
    const w = window as IdleWindow;
    if (w.requestIdleCallback) w.requestIdleCallback(cb, { timeout: 3000 });
    else window.setTimeout(cb, 300);
  };
  const next = () => {
    const load = queue.shift();
    if (!load) return;
    idle(() => void load().then(next, next));
  };
  // 等首頁自己的資料請求先出去
  window.setTimeout(next, 1500);
}
