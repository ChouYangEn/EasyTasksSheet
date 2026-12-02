/** 月曆共用的日期文字（任務月曆、回報箱）。週一起始，與日期選擇器一致。 */
import { format, parse } from 'date-fns';

/** 週起始日（1 = 週一），可調 */
export const WEEK_STARTS_ON = 1 as const;

const WEEKDAY_NAMES = ['日', '一', '二', '三', '四', '五', '六'] as const;

/** 依 WEEK_STARTS_ON 排好的星期標題 */
export const WEEKDAY_LABELS = Array.from({ length: 7 }, (_, i) => WEEKDAY_NAMES[(i + WEEK_STARTS_ON) % 7]!);

export const toDateKey = (d: Date) => format(d, 'yyyy-MM-dd');

/** YYYY-MM-DD → 本地時間的 Date（不受時區位移影響） */
export function fromDateKey(key: string): Date {
  return parse(key, 'yyyy-MM-dd', new Date());
}

/** 11 月 24 日 星期二 */
export function dayLabel(key: string): string {
  const d = fromDateKey(key);
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 星期${WEEKDAY_NAMES[d.getDay()]}`;
}

/** 11/28 */
export const monthDay = (key: string) => {
  const d = fromDateKey(key);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};
