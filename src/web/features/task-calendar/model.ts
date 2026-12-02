/*
 * 任務月曆（docs/design/task-calendar.md）的純函式：可見範圍、任務 → 日期區間、
 * 每週切段與堆疊（lane）、「+N 更多」計算、拖曳日期換算與文案。
 * 不依賴 React / DOM，方便單元測試（model.test.ts）。
 *
 * 日期一律是 YYYY-MM-DD 字串（本地日期；lib/dates.ts 的工具），字串可直接比大小。
 */
import {
  addDaysYmd,
  addMonthsYmd,
  diffDays,
  lastDayOfMonth,
  parseYmd,
  weekdayIndex,
} from '../../lib/dates.ts';

export type CalMode = 'month' | 'week';
export type ColorBy = 'project' | 'status';

export const CAL_MODES: readonly CalMode[] = ['month', 'week'];
export const CAL_MODE_LABEL: Record<CalMode, string> = { month: '月', week: '週' };
export const COLOR_BY_LABEL: Record<ColorBy, string> = { project: '依專案', status: '依狀態' };

export const parseCalMode = (v: string | null | undefined): CalMode | null =>
  v === 'month' || v === 'week' ? v : null;
export const parseColorBy = (v: string | null | undefined): ColorBy | null =>
  v === 'project' || v === 'status' ? v : null;
/** 網址的 date=YYYY-MM-DD；不合法回傳 null */
export const parseAnchor = (v: string | null | undefined): string | null => (parseYmd(v) ? v! : null);

// ── 可見範圍 ─────────────────────────────────────

/** 該日所在週的週一（週一起始，與日期選擇器一致） */
export function weekStartOf(day: string): string {
  const w = weekdayIndex(day); // 0 = 週日
  return addDaysYmd(day, -((w + 6) % 7));
}

export type VisibleRange = {
  /** 第一天（週一） */
  start: string;
  /** 最後一天（週日） */
  end: string;
  /** 每週的週一 */
  weeks: string[];
  /** 月檢視：該月（YYYY-MM）；週檢視為 null */
  month: string | null;
};

/** 月檢視：涵蓋該月的完整週（4–6 週）；週檢視：該週 */
export function visibleRange(mode: CalMode, anchor: string): VisibleRange {
  if (mode === 'week') {
    const start = weekStartOf(anchor);
    return { start, end: addDaysYmd(start, 6), weeks: [start], month: null };
  }
  const first = `${anchor.slice(0, 7)}-01`;
  const start = weekStartOf(first);
  const end = addDaysYmd(weekStartOf(lastDayOfMonth(first)), 6);
  const weeks: string[] = [];
  for (let w = start; w <= end; w = addDaysYmd(w, 7)) weeks.push(w);
  return { start, end, weeks, month: anchor.slice(0, 7) };
}

/** 上一 / 下一期間的錨點日（月檢視回傳該月 1 日） */
export function shiftAnchor(mode: CalMode, anchor: string, delta: number): string {
  if (mode === 'week') return addDaysYmd(anchor, 7 * delta);
  return addMonthsYmd(`${anchor.slice(0, 7)}-01`, delta);
}

/** 今天是否在目前期間內（停用「今天」鈕用） */
export function containsDay(range: VisibleRange, day: string): boolean {
  if (range.month) return day.slice(0, 7) === range.month;
  return day >= range.start && day <= range.end;
}

/** 標題：2026 年 12 月；週檢視：2026 年 11/30 – 12/6（跨年寫完整年份） */
export function rangeTitle(mode: CalMode, range: VisibleRange): string {
  if (mode === 'month' && range.month)
    return `${range.month.slice(0, 4)} 年 ${Number(range.month.slice(5, 7))} 月`;
  const md = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;
  const y1 = range.start.slice(0, 4);
  const y2 = range.end.slice(0, 4);
  return y1 === y2
    ? `${y1} 年 ${md(range.start)} – ${md(range.end)}`
    : `${y1}/${md(range.start)} – ${y2}/${md(range.end)}`;
}

// ── 任務 → 日期區間 ──────────────────────────────

export type SpanKind = 'range' | 'due' | 'start';
export type TaskSpan = { start: string; end: string; kind: SpanKind };
export type DatedTask = { id: number; startDate: string | null; dueDate: string | null };

/**
 * 開始日 + 到期日 → 跨日區間（到期日早於開始日時取兩者的先後）；只有到期日 → 放在到期日；
 * 只有開始日 → 放在開始日；都沒有 → null（未排程）。
 */
export function taskSpan(t: Pick<DatedTask, 'startDate' | 'dueDate'>): TaskSpan | null {
  const s = t.startDate;
  const d = t.dueDate;
  if (s && d) return s <= d ? { start: s, end: d, kind: 'range' } : { start: d, end: s, kind: 'range' };
  if (d) return { start: d, end: d, kind: 'due' };
  if (s) return { start: s, end: s, kind: 'start' };
  return null;
}

export const isUnscheduled = (t: Pick<DatedTask, 'startDate' | 'dueDate'>) => !t.startDate && !t.dueDate;

// ── 每週切段與堆疊 ───────────────────────────────

export type Segment<T> = {
  task: T;
  span: TaskSpan;
  /** 週內欄位（0 = 週一） */
  col: number;
  /** 佔幾天（1–7） */
  len: number;
  /** 堆疊層（0 = 最上層） */
  lane: number;
  /** 區間在本週之前就開始 / 本週之後才結束（畫成未封口的端點） */
  continuesBefore: boolean;
  continuesAfter: boolean;
};

export type WeekLayout<T> = {
  weekStart: string;
  /** 本週 7 天 */
  days: string[];
  segments: Segment<T>[];
  laneCount: number;
};

/** 排序：開始早的在上；同一天開始時較長的在上；再依區間種類（跨日優先）與 id，結果穩定 */
function compareSpans<T extends DatedTask>(a: { t: T; s: TaskSpan }, b: { t: T; s: TaskSpan }): number {
  if (a.s.start !== b.s.start) return a.s.start < b.s.start ? -1 : 1;
  const la = diffDays(a.s.start, a.s.end);
  const lb = diffDays(b.s.start, b.s.end);
  if (la !== lb) return lb - la;
  const rank = { range: 0, start: 1, due: 2 } as const;
  if (rank[a.s.kind] !== rank[b.s.kind]) return rank[a.s.kind] - rank[b.s.kind];
  return a.t.id - b.t.id;
}

/**
 * 依週切段並堆疊。只處理與可見範圍重疊的任務（數百件任務時只算畫面上的幾週）。
 * 堆疊：每週獨立，依 compareSpans 的順序放進第一個「最後佔用欄 < 本段起始欄」的層。
 */
export function layoutWeeks<T extends DatedTask>(
  tasks: readonly T[],
  weekStarts: readonly string[],
  spanOf: (t: T) => TaskSpan | null = taskSpan,
): WeekLayout<T>[] {
  if (!weekStarts.length) return [];
  const rangeStart = weekStarts[0]!;
  const rangeEnd = addDaysYmd(weekStarts.at(-1)!, 6);
  const visible: { t: T; s: TaskSpan }[] = [];
  for (const t of tasks) {
    const s = spanOf(t);
    if (s && s.end >= rangeStart && s.start <= rangeEnd) visible.push({ t, s });
  }
  visible.sort(compareSpans);

  return weekStarts.map((weekStart) => {
    const weekEnd = addDaysYmd(weekStart, 6);
    const days = Array.from({ length: 7 }, (_, i) => addDaysYmd(weekStart, i));
    const laneEnds: number[] = [];
    const segments: Segment<T>[] = [];
    for (const { t, s } of visible) {
      if (s.end < weekStart || s.start > weekEnd) continue;
      const from = s.start < weekStart ? weekStart : s.start;
      const to = s.end > weekEnd ? weekEnd : s.end;
      const col = diffDays(weekStart, from);
      const len = diffDays(from, to) + 1;
      let lane = laneEnds.findIndex((end) => end < col);
      if (lane < 0) {
        lane = laneEnds.length;
        laneEnds.push(-1);
      }
      laneEnds[lane] = col + len - 1;
      segments.push({
        task: t,
        span: s,
        col,
        len,
        lane,
        continuesBefore: s.start < weekStart,
        continuesAfter: s.end > weekEnd,
      });
    }
    return { weekStart, days, segments, laneCount: laneEnds.length };
  });
}

export type VisibleWeek<T> = {
  shown: Segment<T>[];
  /** 每一天（0–6）被收起來的件數 */
  hidden: number[];
  /** 顯示的層數（含「+N 更多」那一層） */
  rows: number;
};

/**
 * 每週最多顯示 maxLanes 層；超過時保留最後一層放「+N 更多」，該層以下的段落收起來，
 * hidden[col] = 那一天被收起來的件數。maxLanes 為 null（週檢視、已展開）時全部顯示。
 */
export function visibleWeek<T>(week: WeekLayout<T>, maxLanes: number | null): VisibleWeek<T> {
  const hidden = [0, 0, 0, 0, 0, 0, 0];
  if (maxLanes == null || week.laneCount <= maxLanes)
    return { shown: week.segments, hidden, rows: week.laneCount };
  const limit = Math.max(0, maxLanes - 1);
  const shown: Segment<T>[] = [];
  for (const seg of week.segments) {
    if (seg.lane < limit) {
      shown.push(seg);
      continue;
    }
    for (let c = seg.col; c < seg.col + seg.len; c++) hidden[c]! += 1;
  }
  return { shown, hidden, rows: maxLanes };
}

/** 某一天的全部任務（「+N 更多」展開清單、播報用），依堆疊順序 */
export function tasksOnDay<T>(week: WeekLayout<T>, col: number): T[] {
  return week.segments
    .filter((s) => s.col <= col && col < s.col + s.len)
    .sort((a, b) => a.lane - b.lane)
    .map((s) => s.task);
}

// ── 拖曳日期換算 ─────────────────────────────────

/** move = 拖整條（平移，保持長度）；start = 拖左端（改開始日）；end = 拖右端（改到期日） */
export type DragMode = 'move' | 'start' | 'end';
export type DatePatch = { startDate?: string | null; dueDate?: string | null };

/**
 * 拖曳 delta 天後要送出的 PATCH（只含有變動的欄位）：
 * - move：有開始日就移開始日、有到期日就移到期日（只有到期日的卡片 = 改到期日）
 * - start：開始日 = min(原起點 + delta, 終點)；只有到期日的卡片拖左端會補上開始日
 * - end：到期日 = max(原終點 + delta, 起點)；只有開始日的卡片拖右端會補上到期日
 * delta = 0 或結果與原值相同 → {}。
 */
export function dragPatch(
  task: Pick<DatedTask, 'startDate' | 'dueDate'>,
  mode: DragMode,
  delta: number,
): DatePatch {
  const span = taskSpan(task);
  if (!span || delta === 0) return {};
  const patch: DatePatch = {};
  if (mode === 'move') {
    if (task.startDate) patch.startDate = addDaysYmd(task.startDate, delta);
    if (task.dueDate) patch.dueDate = addDaysYmd(task.dueDate, delta);
  } else if (mode === 'start') {
    const next = addDaysYmd(span.start, delta);
    patch.startDate = next > span.end ? span.end : next;
    // 原本開始日晚於到期日（顛倒的資料）：以區間終點為到期日，一併修正
    if (task.startDate && task.dueDate && task.startDate > task.dueDate) patch.dueDate = span.end;
  } else {
    const next = addDaysYmd(span.end, delta);
    patch.dueDate = next < span.start ? span.start : next;
    if (task.startDate && task.dueDate && task.startDate > task.dueDate) patch.startDate = span.start;
  }
  for (const k of ['startDate', 'dueDate'] as const) if (k in patch && patch[k] === task[k]) delete patch[k];
  return patch;
}

/** 從未排程拖進某天：設定到期日 */
export const schedulePatch = (day: string): DatePatch => ({ dueDate: day });

/** 套用 patch 後的任務（預覽用） */
export const withPatch = <T extends DatedTask>(t: T, patch: DatePatch): T => ({ ...t, ...patch });

/** 11/26 */
export const monthDay = (s: string) => `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}`;

/** 日期區間說明：12/01 – 12/05、12/05 到期、12/01 開始 */
export function spanText(span: TaskSpan): string {
  if (span.kind === 'due') return `${monthDay(span.end)} 到期`;
  if (span.kind === 'start') return `${monthDay(span.start)} 開始`;
  return span.start === span.end ? monthDay(span.start) : `${monthDay(span.start)} – ${monthDay(span.end)}`;
}

/** 復原紀錄文案：改『X』的日期（12/01–12/05） */
export function dateUndoLabel(title: string, t: Pick<DatedTask, 'startDate' | 'dueDate'>): string {
  const s = taskSpan(t);
  return s ? `改『${title}』的日期（${spanText(s)}）` : `改『${title}』的日期`;
}

/** 鍵盤：Alt + ←/→ 一天、Alt + ↑/↓ 一週 */
export function keyboardDelta(key: string): number {
  return ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>)[key] ?? 0;
}
