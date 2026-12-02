import { useCallback } from 'react';
import type { Task } from '../../../shared/tasks.ts';
import { useCurrentUser } from '../../lib/auth.ts';
import type { UndoHandleRef } from '../../lib/taskUndo.ts';
import { quote } from '../../lib/taskUndoModel.ts';
import { toast } from '../../lib/toast.ts';
import { performUndoEntry } from '../../lib/undo.ts';
import { useOptimisticUpdate } from './data.ts';

/** 完成後的提示停留時間（帶「復原」鈕） */
export const DONE_TOAST_MS = 6000;

/**
 * 改任務狀態（「我的工作」的完成圈與狀態選單、手機任務清單卡片的完成圈共用）。
 * 樂觀更新、可復原；改成完成類狀態（done = true）時跳出「已完成『…』」提示，上面有「復原」
 * ——手機沒有 Ctrl+Z，需要一個看得到的復原入口。失敗時樂觀更新會回復，錯誤由全域提示顯示。
 */
export function useStatusChange() {
  const me = useCurrentUser();
  const { mutateAsync } = useOptimisticUpdate();
  const meId = me?.id;
  return useCallback(
    (task: Task, statusId: number, done: boolean) => {
      const handle: UndoHandleRef = { id: null };
      const name = quote(task.title);
      mutateAsync({
        id: task.id,
        patch: { statusId },
        userId: meId,
        undo: done ? { label: `完成任務${name}`, handle } : { handle },
      }).then(
        () => {
          if (!done) return;
          toast({
            tone: 'success',
            title: `已完成${name}`,
            action: { label: '復原', onClick: () => void performUndoEntry(handle.id) },
            duration: DONE_TOAST_MS,
          });
        },
        () => undefined,
      );
    },
    [mutateAsync, meId],
  );
}
