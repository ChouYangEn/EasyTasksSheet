import { useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { readTodoParam } from './model.ts';

/*
 * 個人待辦詳情（TodoInspector）以網址 `?todo=<id>` 驅動。
 * 「我的工作」清單與個人待辦卡片都能開啟同一個 inspector，所以把開啟與「關閉後 focus 回到哪裡」放在這裡共用
 * （做法同 lib/openTask.ts）。
 */

let returnFocusTo: HTMLElement | null = null;

/** 取出並清除開啟時記住的元素（已不在畫面上則回傳 null） */
export function takeTodoReturnFocus(): HTMLElement | null {
  const el = returnFocusTo;
  returnFocusTo = null;
  return el?.isConnected ? el : null;
}

/** 不要在關閉後把 focus 放回原處（例如該筆已被刪除） */
export function forgetTodoReturnFocus() {
  returnFocusTo = null;
}

/** 開啟某筆個人待辦的詳情：記住目前 focus 的元素，網址加上 ?todo=<id> */
export function useOpenTodo(): (id: number) => void {
  const [sp, setSp] = useSearchParams();
  const current = readTodoParam(sp);
  return useCallback(
    (id: number) => {
      const el = document.activeElement;
      if (el instanceof HTMLElement && el !== document.body) returnFocusTo = el;
      setSp(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('todo', String(id));
          return next;
        },
        // 已開著另一筆時以 replace 切換，避免上一頁要按很多次
        { replace: current != null },
      );
    },
    [current, setSp],
  );
}
