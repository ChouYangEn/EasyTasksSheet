import { useEffect, useRef } from 'react';
import { QuickAdd } from '../features/tasks/QuickAdd.tsx';
import { GLOBAL_QUICKADD_ATTR } from '../lib/shortcuts.ts';
import { Button } from '../ui/index.ts';
import { closeAddSheet, openAddSheet, takeAddSheetReturnFocus, useAddSheetOpen } from './addSheet.ts';

/**
 * 手機的新增面板（docs/design/ui-b-p4.md §3）：從底部滑出，輸入框佔整個螢幕寬，
 * 重用頂欄快速新增的解析與標籤（預設指派給自己、看得懂開頭或結尾的日期 / @人 / #專案）。
 * 關閉：右上角 ✕、Esc、點背景、手機的返回鍵（<dialog> 的 cancel）。建立後自動收起，由右下角的提示告知結果。
 *
 * 原生 <dialog> + showModal：焦點鎖在面板內、背景不可操作，其他全域快捷鍵也會因為「有對話框開著」而暫停。
 * 只在手機寬度掛載（AppShell）。
 */
export function AddSheet() {
  const open = useAddSheetOpen();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      // showModal 會把焦點給面板裡第一個可聚焦的元素（關閉鈕）；要的是輸入框，手機鍵盤才會直接彈出
      el.querySelector<HTMLInputElement>('input')?.focus();
    } else if (!open && el.open) {
      el.close();
      const back = takeAddSheetReturnFocus();
      if (back?.isConnected) back.focus();
    }
  }, [open]);

  // 卸載（視窗被拉寬到桌面版面）時一併收起，下次回到手機寬度不會自己彈出來
  useEffect(() => closeAddSheet, []);

  return (
    <>
      {/*
        頂欄的快速新增在手機不存在。快捷鍵 N 與各頁空畫面的「新增任務」都是去 focus 帶有這個屬性的元素，
        所以放一個看不見的替身：一被 focus 就打開新增面板，焦點在面板關閉後還給原本的按鈕。
      */}
      <span
        className="add-sheet-proxy"
        tabIndex={-1}
        aria-hidden="true"
        {...{ [GLOBAL_QUICKADD_ATTR]: '' }}
        onFocus={(e) => {
          const from = e.relatedTarget instanceof HTMLElement ? e.relatedTarget : null;
          e.currentTarget.blur();
          openAddSheet(from);
        }}
      />
      <dialog
        ref={ref}
        className="add-sheet"
        aria-label="新增任務"
        data-testid="add-sheet"
        onCancel={(e) => {
          e.preventDefault();
          closeAddSheet();
        }}
        onClick={(e) => {
          // 點在 <dialog> 本身（面板以外的遮罩區域）才關閉
          if (e.target !== e.currentTarget) return;
          const r = e.currentTarget.getBoundingClientRect();
          const inside =
            e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
          if (!inside) closeAddSheet();
        }}
      >
        {open && (
          <div className="add-sheet-body">
            <div className="add-sheet-grab" aria-hidden="true" />
            <div className="add-sheet-head">
              <h2 className="add-sheet-title">新增任務</h2>
              <Button
                variant="ghost"
                iconOnly
                icon="x"
                className="add-sheet-close"
                aria-label="關閉新增面板"
                onClick={closeAddSheet}
              />
            </div>
            <QuickAdd
              sheet
              fullWidth
              label="任務標題"
              placeholder="例如：明天 交週報"
              onEscape={closeAddSheet}
              onSubmitted={closeAddSheet}
            />
          </div>
        )}
      </dialog>
    </>
  );
}
