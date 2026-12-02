import type { ReactNode } from 'react';
import { useCan } from '../../lib/permissions.ts';
import { focusGlobalQuickAdd } from '../../lib/quickAddFocus.ts';
import { Button, EmptyState, type IconName } from '../../ui/index.ts';

/** 「新增任務」主要按鈕：叫出頂欄的快速新增。沒有編輯任務權限的人不顯示。 */
export function AddTaskButton({
  size = 'md',
  onClick = focusGlobalQuickAdd,
}: {
  size?: 'sm' | 'md';
  /** 預設叫出頂欄快速新增；頁面自己有輸入框時可改成聚焦那一個 */
  onClick?: () => void;
}) {
  const canEdit = useCan('tasks.edit');
  if (!canEdit) return null;
  return (
    <Button variant="primary" size={size} icon="plus" onClick={() => onClick()} data-testid="empty-add-task">
      新增任務
    </Button>
  );
}

/**
 * 一個任務都還沒有時的空畫面（清單、看板、月曆、甘特圖、團隊近況共用；docs/design/ui-b-p7.md §3）：
 * 一句說明＋「新增任務」。沒有權限的人只看到說明。
 */
export function NoTasksYet({
  icon,
  description,
  onAdd,
}: {
  icon?: IconName;
  /** 有權限新增時的說明（這一頁新增後會怎麼出現） */
  description: ReactNode;
  onAdd?: () => void;
}) {
  const canEdit = useCan('tasks.edit');
  return (
    <div data-testid="no-tasks-yet">
      <EmptyState
        icon={icon}
        title="還沒有任務"
        description={canEdit ? description : '有任務之後會顯示在這裡。'}
        action={canEdit ? <AddTaskButton onClick={onAdd} /> : undefined}
      />
    </div>
  );
}
