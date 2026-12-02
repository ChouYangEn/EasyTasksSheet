/**
 * 任務月曆的指標拖曳（docs/design/task-calendar.md §4）：
 * - 拖色條本體 = 平移；拖左 / 右端把手 = 改開始日 / 到期日；拖未排程清單的項目 = 設定到期日。
 * - 落點以 document.elementsFromPoint 找底下的日格（[data-cal-date]），不依賴 dnd-kit 的 droppable：
 *   預覽時色條會換週重新排版，原本按下的元素可能被卸載，所以事件掛在 window 上。
 * - 移動 5px 後才算拖曳；沒有拖曳的放開交給原生 click（開啟詳情）。拖曳後的那次 click 會被吃掉。
 * - Esc 取消；拖曳中暫停全域快捷鍵。
 */
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { Task } from '../../../shared/tasks.ts';
import { diffDays } from '../../lib/dates.ts';
import { suspendGlobalShortcuts } from '../../lib/shortcuts.ts';
import { dragPatch, schedulePatch, type DatePatch, type DragMode } from './model.ts';

const THRESHOLD = 5;

export type DragSource = { kind: 'bar'; task: Task; mode: DragMode } | { kind: 'schedule'; task: Task };

export type CalDrag = {
  source: DragSource;
  /** 按下時指標底下的日期（色條拖曳的基準） */
  grabDate: string | null;
  /** 指標目前所在的日期（不在月曆上為 null） */
  overDate: string | null;
  x: number;
  y: number;
};

type Pending = {
  source: DragSource;
  pointerId: number;
  originX: number;
  originY: number;
  /** 按下時指標底下的日期（色條拖曳的基準） */
  grabDate: string | null;
  started: boolean;
  overDate: string | null;
};

/** 指標位置底下的日格日期（穿透色條等上層元素） */
export function dateAtPoint(x: number, y: number): string | null {
  const stack = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(x, y) : [];
  for (const el of stack) {
    const cell = (el as HTMLElement).closest?.('[data-cal-date]');
    if (cell) return (cell as HTMLElement).dataset.calDate ?? null;
  }
  return null;
}

/** 拖曳結果 → PATCH（不在月曆上或沒有變化時為 null） */
export function dropPatch(
  source: DragSource,
  grabDate: string | null,
  overDate: string | null,
): DatePatch | null {
  if (!overDate) return null;
  if (source.kind === 'schedule') return schedulePatch(overDate);
  if (!grabDate) return null;
  const patch = dragPatch(source.task, source.mode, diffDays(grabDate, overDate));
  return Object.keys(patch).length ? patch : null;
}

export function useCalendarDrag({
  enabled,
  onDrop,
}: {
  enabled: boolean;
  onDrop: (task: Task, patch: DatePatch, source: DragSource) => void;
}) {
  const [drag, setDrag] = useState<CalDrag | null>(null);
  const pending = useRef<Pending | null>(null);
  /** 拖曳放開後，緊接著的 click 不開啟詳情 */
  const suppressClick = useRef(false);
  const onDropRef = useRef(onDrop);
  useEffect(() => {
    onDropRef.current = onDrop;
  }, [onDrop]);

  const finish = useCallback(() => {
    pending.current = null;
    setDrag(null);
  }, []);

  const start = useCallback(
    (e: ReactPointerEvent<HTMLElement>, source: DragSource) => {
      if (!enabled || e.button !== 0 || e.ctrlKey || e.metaKey) return;
      e.stopPropagation();
      pending.current = {
        source,
        pointerId: e.pointerId,
        originX: e.clientX,
        originY: e.clientY,
        grabDate: dateAtPoint(e.clientX, e.clientY),
        started: false,
        overDate: null,
      };
    },
    [enabled],
  );

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const p = pending.current;
      if (!p || p.pointerId !== e.pointerId) return;
      if (!p.started) {
        if (Math.hypot(e.clientX - p.originX, e.clientY - p.originY) < THRESHOLD) return;
        p.started = true;
      }
      e.preventDefault();
      const over = dateAtPoint(e.clientX, e.clientY);
      p.overDate = over;
      setDrag({ source: p.source, grabDate: p.grabDate, overDate: over, x: e.clientX, y: e.clientY });
    };
    const onUp = (e: PointerEvent) => {
      const p = pending.current;
      if (!p || p.pointerId !== e.pointerId) return;
      finish();
      if (!p.started) return;
      suppressClick.current = true;
      window.setTimeout(() => (suppressClick.current = false), 0);
      const over = dateAtPoint(e.clientX, e.clientY) ?? p.overDate;
      const patch = dropPatch(p.source, p.grabDate, over);
      if (patch) onDropRef.current(p.source.task, patch, p.source);
    };
    const onCancel = (e: PointerEvent) => {
      if (pending.current?.pointerId === e.pointerId) finish();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
    };
  }, [finish]);

  // 拖曳中：Esc 取消、暫停全域快捷鍵、禁止選取文字
  const dragging = drag != null;
  useEffect(() => {
    if (!dragging) return;
    const release = suspendGlobalShortcuts();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      finish();
    };
    window.addEventListener('keydown', onKey, true);
    document.body.dataset.calDragging = 'true';
    return () => {
      release();
      window.removeEventListener('keydown', onKey, true);
      delete document.body.dataset.calDragging;
    };
  }, [dragging, finish]);

  /** 目前的預覽：哪個任務、套用哪些日期 */
  const preview = drag
    ? { taskId: drag.source.task.id, patch: dropPatch(drag.source, drag.grabDate, drag.overDate) }
    : null;

  /** click 處理前呼叫：剛拖曳完的 click 回傳 true（應忽略） */
  const consumeClick = useCallback(() => {
    if (!suppressClick.current) return false;
    suppressClick.current = false;
    return true;
  }, []);

  return { drag, preview, start, consumeClick };
}
