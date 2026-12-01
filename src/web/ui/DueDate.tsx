import { todayString } from '../lib/format.ts';
import { dueAttrs, formatLongDate, formatShortYmd } from '../lib/dates.ts';
import './date.css';

/**
 * 到期日顯示（全站共用）：未完成且已過期 → overdue 色；今天到期 → warning 色；已完成不標。
 * - short：12/05（跨年 2027/01/02）；狀態以 title 與螢幕閱讀器文字補充
 * - long：2026/12/05（週六），後面直接寫「已逾期 3 天」/「今天到期」
 */
export function DueDate({
  date,
  done = false,
  format = 'short',
  today: todayProp,
  className = '',
  text,
}: {
  date: string | null | undefined;
  done?: boolean;
  format?: 'short' | 'long';
  today?: string;
  className?: string;
  /** 自訂顯示文字 */
  text?: string;
}) {
  if (!date) return null;
  const today = todayProp ?? todayString();
  const { note, ...attrs } = dueAttrs(date, done, today);
  const shown = text ?? (format === 'long' ? formatLongDate(date) : formatShortYmd(date, today));
  return (
    <span
      {...attrs}
      // is-overdue：相容各功能既有的樣式與測試（personal、overview…）
      className={`ui-due${attrs['data-due'] === 'overdue' ? ' is-overdue' : ''} ${className}`.trim()}
    >
      {shown}
      {note &&
        (format === 'long' ? (
          <span className="ui-due-note">{note}</span>
        ) : (
          <span className="sr-only">，{note}</span>
        ))}
    </span>
  );
}
