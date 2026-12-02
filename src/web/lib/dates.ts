/**
 * 純日期（YYYY-MM-DD）工具：日期選擇器、到期日顯示共用（docs/design/date-picker.md）。
 *
 * 一律以「本地日期」運算：字串 → new Date(y, m-1, d)，再以 toDateString 轉回，
 * 不經過 toISOString / Date.parse('YYYY-MM-DD')（那兩者是 UTC，台灣時區會差一天）。
 */
import {
  addDays,
  addMonths,
  addWeeks,
  differenceInCalendarDays,
  endOfMonth,
  isValid,
  startOfMonth,
  startOfWeek,
} from 'date-fns';
import { toDateString, todayString } from './format.ts';

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** YYYY-MM-DD → 本地午夜的 Date；格式或日期不合法（2026-02-30）回傳 null */
export function parseYmd(s: string | null | undefined): Date | null {
  const m = s ? YMD.exec(s) : null;
  if (!m) return null;
  return makeDate(Number(m[1]), Number(m[2]), Number(m[3]));
}

function makeDate(y: number, mo: number, d: number): Date | null {
  if (y < 1900 || y > 9999 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, mo - 1, d);
  // 2026-02-30 會被 JS 進位成 3/2，比對回來不同即為不合法
  if (!isValid(dt) || dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return dt;
}

export const ymd = toDateString;

/** 日期字串加減天數（本地日期，跨月 / 跨年 / 夏令時間皆正確） */
export function addDaysYmd(s: string, n: number): string {
  const d = parseYmd(s);
  return d ? ymd(addDays(d, n)) : s;
}

export function addMonthsYmd(s: string, n: number): string {
  const d = parseYmd(s);
  return d ? ymd(addMonths(d, n)) : s;
}

/** b − a 的日曆天數 */
export function diffDays(a: string, b: string): number {
  const da = parseYmd(a);
  const db = parseYmd(b);
  return da && db ? differenceInCalendarDays(db, da) : 0;
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const;
/** 表頭：週一起始 */
export const WEEKDAY_HEADERS = ['一', '二', '三', '四', '五', '六', '日'] as const;

/** 0 = 週日 … 6 = 週六 */
export function weekdayIndex(s: string): number {
  return parseYmd(s)?.getDay() ?? 0;
}

/** 「週六」 */
export function weekdayLabel(s: string): string {
  const d = parseYmd(s);
  return d ? `週${WEEKDAYS[d.getDay()]}` : '';
}

export function isWeekend(s: string): boolean {
  const w = weekdayIndex(s);
  return w === 0 || w === 6;
}

/** 2026-12-05 → 2026/12/05（週六） */
export function formatLongDate(s: string): string {
  return parseYmd(s) ? `${s.replaceAll('-', '/')}（${weekdayLabel(s)}）` : s;
}

/** 2026-12-05 → 12/05（今年）或 2027/01/02（跨年） */
export function formatShortYmd(s: string, today: string): string {
  return s.slice(0, 4) === today.slice(0, 4) ? `${s.slice(5, 7)}/${s.slice(8, 10)}` : s.replaceAll('-', '/');
}

/** 相對說明：今天、明天、昨天、3 天後、2 天前 */
export function relativeLabel(s: string, today: string): string {
  const n = diffDays(today, s);
  if (n === 0) return '今天';
  if (n === 1) return '明天';
  if (n === 2) return '後天';
  if (n === -1) return '昨天';
  return n > 0 ? `${n} 天後` : `${-n} 天前`;
}

/** 月曆格：週一起始，固定 6 週 × 7 天（高度不跳動） */
export function monthMatrix(month: string): string[][] {
  const first = parseYmd(`${month.slice(0, 7)}-01`) ?? new Date();
  let cur = startOfWeek(startOfMonth(first), { weekStartsOn: 1 });
  const weeks: string[][] = [];
  for (let w = 0; w < 6; w++) {
    const row: string[] = [];
    for (let i = 0; i < 7; i++) {
      row.push(ymd(cur));
      cur = addDays(cur, 1);
    }
    weeks.push(row);
  }
  return weeks;
}

export function monthTitle(month: string): string {
  return `${Number(month.slice(0, 4))} 年 ${Number(month.slice(5, 7))} 月`;
}

export function lastDayOfMonth(s: string): string {
  const d = parseYmd(s);
  return d ? ymd(endOfMonth(d)) : s;
}

/** 日期是否在 [min, max] 內（空值表示不限） */
export function inBounds(s: string, min?: string, max?: string): boolean {
  return (!min || s >= min) && (!max || s <= max);
}

// ── 文字輸入解析 ─────────────────────────────────

const CN_WEEKDAY: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };

/** 本週（週一起始）的某一天 */
function weekdayOf(today: string, weekday: number, weekOffset: number): string {
  const t = parseYmd(today)!;
  const monday = startOfWeek(t, { weekStartsOn: 1 });
  const idx = weekday === 0 ? 6 : weekday - 1;
  return ymd(addDays(addWeeks(monday, weekOffset), idx));
}

/**
 * 把使用者打的字解析成日期。回傳：
 * - 'YYYY-MM-DD'：解析成功
 * - ''：空字串（清除）
 * - null：看不懂
 *
 * 支援：2026-12-05、2026/12/5、2026.12.5、20261205、12/5、12-05、12月5日、5號（本月）、
 * 今天 / 明天 / 後天 / 昨天、週五（本週，已過則下週）、下週一、本週五、下週（下週一）、
 * +3 / -2（天）、+2w / 2週後 / 3天後 / 1個月後、月底、today / tomorrow。
 */
export function parseDateText(raw: string, today: string): string | null {
  const s = raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[／．]/g, '/');
  if (!s) return '';
  const t = parseYmd(today);
  if (!t) return null;
  const year = t.getFullYear();
  const ok = (d: Date | null) => (d ? ymd(d) : null);
  let m: RegExpExecArray | null;

  if ((m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s)))
    return ok(makeDate(Number(m[1]), Number(m[2]), Number(m[3])));
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return ok(makeDate(Number(m[1]), Number(m[2]), Number(m[3])));
  if ((m = /^(\d{4})年(\d{1,2})月(\d{1,2})[日號号]?$/.exec(s)))
    return ok(makeDate(Number(m[1]), Number(m[2]), Number(m[3])));
  if ((m = /^(\d{1,2})[-/.](\d{1,2})$/.exec(s)) || (m = /^(\d{1,2})月(\d{1,2})[日號号]?$/.exec(s)))
    return ok(makeDate(year, Number(m[1]), Number(m[2])));
  if ((m = /^(\d{1,2})[日號号]$/.exec(s))) return ok(makeDate(year, t.getMonth() + 1, Number(m[1])));

  switch (s) {
    case '今天':
    case '今日':
    case 'today':
    case 't':
      return today;
    case '明天':
    case '明日':
    case 'tomorrow':
    case 'tmr':
      return addDaysYmd(today, 1);
    case '後天':
    case '后天':
      return addDaysYmd(today, 2);
    case '大後天':
      return addDaysYmd(today, 3);
    case '昨天':
    case 'yesterday':
      return addDaysYmd(today, -1);
    case '下週':
    case '下周':
    case '下星期':
    case '下禮拜':
    case 'nextweek':
      return weekdayOf(today, 1, 1);
    case '月底':
      return lastDayOfMonth(today);
    case '下個月':
    case '下月':
      return addMonthsYmd(today, 1);
  }

  // +3、-2、+2w、+1m、3天後、2週後、1個月後、3天前
  if ((m = /^([+-])(\d{1,3})([dwm天週周月]?)$/.exec(s))) {
    const n = Number(m[2]) * (m[1] === '-' ? -1 : 1);
    return shift(today, n, m[3]!);
  }
  if ((m = /^(\d{1,3})(天|日|週|周|星期|禮拜|個?月)([後后前])$/.exec(s))) {
    const n = Number(m[1]) * (m[3] === '前' ? -1 : 1);
    return shift(today, n, m[2]!);
  }

  // 週五 / 星期五 / 禮拜五：本週那天，已過則下週；下週五、本週五 / 這週五
  if ((m = /^(下下|下|本|這|这)?(?:週|周|星期|禮拜|礼拜)([一二三四五六日天])$/.exec(s))) {
    const wd = CN_WEEKDAY[m[2]!]!;
    if (m[1] === '下下') return weekdayOf(today, wd, 2);
    if (m[1] === '下') return weekdayOf(today, wd, 1);
    const thisWeek = weekdayOf(today, wd, 0);
    if (m[1]) return thisWeek;
    return thisWeek < today ? weekdayOf(today, wd, 1) : thisWeek;
  }
  return null;
}

function shift(today: string, n: number, unit: string): string {
  if (/^[w週周]|星期|禮拜/.test(unit)) return addDaysYmd(today, n * 7);
  if (/[m月]/.test(unit)) return addMonthsYmd(today, n);
  return addDaysYmd(today, n);
}

/** 可直接 commit 的完整日期寫法（輸入時不用等 Enter；與原生 date input 的「打完即生效」一致） */
export function isCompleteDateText(raw: string): boolean {
  return /^\s*\d{4}[-/.]\d{1,2}[-/.]\d{2}\s*$/.test(raw);
}

// ── 快捷選項 ─────────────────────────────────

export type QuickPick = { label: string; value: string };

/** 今天、明天、下週一、一週後（皆相對於今天） */
export function quickPicks(today: string): QuickPick[] {
  return [
    { label: '今天', value: today },
    { label: '明天', value: addDaysYmd(today, 1) },
    { label: '下週一', value: weekdayOf(today, 1, 1) },
    { label: '一週後', value: addDaysYmd(today, 7) },
  ];
}

/** 回顧情境（匯報期間、稽核紀錄的自訂區間）：今天、昨天、一週前、一個月前 */
export function pastQuickPicks(today: string): QuickPick[] {
  return [
    { label: '今天', value: today },
    { label: '昨天', value: addDaysYmd(today, -1) },
    { label: '一週前', value: addDaysYmd(today, -7) },
    { label: '一個月前', value: addMonthsYmd(today, -1) },
  ];
}

// ── 區間（開始 ↔ 結束成對的欄位）─────────────────────────────────

/** 正在編輯區間的哪一端 */
export type RangePart = 'start' | 'end';

export type RangeView = {
  /** 月曆上要標示的區間（任一端可能未設定） */
  start: string;
  end: string;
  /** 兩端都有且順序正確：可畫出連續色帶 */
  valid: boolean;
  /** 目前顯示的是「如果選這一天」的預覽，而不是已存的值 */
  preview: boolean;
};

/**
 * 月曆 / 摘要要顯示的區間：把候選日期（滑鼠停留、鍵盤焦點或打字解析出的日期）代入正在編輯的那一端。
 * 沒有候選、或候選等於目前的值時，回傳已存的區間。
 */
export function rangeView(
  part: RangePart | undefined,
  rangeStart: string | undefined,
  rangeEnd: string | undefined,
  candidate?: string | null,
): RangeView {
  let start = rangeStart ?? '';
  let end = rangeEnd ?? '';
  let preview = false;
  if (part && candidate) {
    const current = part === 'start' ? start : end;
    if (candidate !== current) {
      preview = true;
      if (part === 'start') start = candidate;
      else end = candidate;
    }
  }
  return { start, end, valid: !!start && !!end && start <= end, preview };
}

/** 區間含頭尾的天數（12/05 → 12/12 = 8 天）；任一端不合法或順序顛倒回傳 null */
export function inclusiveDayCount(start: string, end: string): number | null {
  if (!parseYmd(start) || !parseYmd(end) || start > end) return null;
  return diffDays(start, end) + 1;
}

/** 摘要用的日期：2026-12-05（六） */
export function formatRangeDate(s: string): string {
  return parseYmd(s) ? `${s}（${weekdayLabel(s).slice(1)}）` : s;
}

/** 「2026-12-05（六）→ 2026-12-12（六）· 8 天」；未設定的一端寫「未設定」 */
export function rangeSummaryText(start: string, end: string): string {
  const days = inclusiveDayCount(start, end);
  const side = (s: string) => (s ? formatRangeDate(s) : '未設定');
  // 全形括號後不再加空格（「（六）→ 」），「未設定」後補一個空格
  const join = (left: string, right: string) => `${left}${left.endsWith('）') ? '' : ' '}${right}`;
  const tail = days != null ? `· ${days} 天` : start && end ? '· 結束早於開始' : '';
  const body = join(side(start), `→ ${side(end)}`);
  return tail ? join(body, tail) : body;
}

export type RangePick = { label: string; start: string; end: string };

/** 一週（週一 ~ 週日），offset = 0 本週、1 下週、-1 上週 */
function weekRange(today: string, offset: number): { start: string; end: string } {
  return { start: weekdayOf(today, 1, offset), end: weekdayOf(today, 0, offset) };
}

function monthRange(today: string, offset: number): { start: string; end: string } {
  const first = `${addMonthsYmd(`${today.slice(0, 7)}-01`, offset).slice(0, 7)}-01`;
  return { start: first, end: lastDayOfMonth(first) };
}

/**
 * 一次設定兩端的快捷區間。
 * - upcoming（排程用）：本週、下週、本月、下個月
 * - past（回顧用，例如稽核紀錄）：近 7 天、本週、上週、本月
 */
export function rangePicks(today: string, kind: 'upcoming' | 'past'): RangePick[] {
  if (kind === 'upcoming')
    return [
      { label: '本週', ...weekRange(today, 0) },
      { label: '下週', ...weekRange(today, 1) },
      { label: '本月', ...monthRange(today, 0) },
      { label: '下個月', ...monthRange(today, 1) },
    ];
  return [
    { label: '近 7 天', start: addDaysYmd(today, -6), end: today },
    { label: '本週', ...weekRange(today, 0) },
    { label: '上週', ...weekRange(today, -1) },
    { label: '本月', ...monthRange(today, 0) },
  ];
}

// ── 到期日狀態 ─────────────────────────────────

export type DueTone = 'overdue' | 'today' | 'normal';

/**
 * 到期日語意：
 * - overdue：未完成且到期日 < 今天（days = 逾期天數）
 * - today：未完成且今天到期
 * - normal：其他（含已完成、未設定）
 */
export function dueState(
  due: string | null | undefined,
  done: boolean,
  today: string,
): { tone: DueTone; days: number } {
  if (!due || done) return { tone: 'normal', days: 0 };
  if (due < today) return { tone: 'overdue', days: diffDays(due, today) };
  if (due === today) return { tone: 'today', days: 0 };
  return { tone: 'normal', days: 0 };
}

/** 給螢幕閱讀器 / tooltip 的狀態說明 */
export function dueStateText(state: { tone: DueTone; days: number }): string {
  return state.tone === 'overdue' ? `已逾期 ${state.days} 天` : state.tone === 'today' ? '今天到期' : '';
}

/**
 * 到期日語意的屬性（給已有自己外觀的地方，例如看板膠囊、甘特圖左欄、個人清單）：
 * 加上 className「ui-due」與 data-due 即套用共用顏色（docs/design/date-picker.md §到期日顯示）。
 */
export function dueAttrs(
  date: string | null | undefined,
  done: boolean,
  today: string = todayString(),
): { className: 'ui-due'; 'data-due': DueTone; title: string | undefined; note: string } {
  const state = dueState(date, done, today);
  const note = dueStateText(state);
  return { className: 'ui-due', 'data-due': state.tone, title: note || undefined, note };
}
