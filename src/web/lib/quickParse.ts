/**
 * 快速新增的文字解析（docs/design/ui-b-p1.md）：看得懂寫在「開頭或結尾」的日期、@人、#專案。
 *
 * 規則：
 * - 以空白（含全形空白）切成一段一段，只從兩端往內剝；一遇到看不懂的就停，所以標題中間的字不會被吃掉
 *   （「跟廠商確認明天的會議」「確認 明天 的會議」都維持原樣）。
 * - 每一類（日期 / 人 / 專案）最多取一個；再遇到同類就停，留在標題。
 * - 日期一律交給日期選擇器的 parseDateText（lib/dates.ts），這裡只多擋掉幾種在標題裡容易誤判的寫法。
 * - @人、#專案 比對不唯一時不猜：回傳候選（picked = null），由畫面請使用者點選；完全對不到就留在標題。
 * - 純函式：今天、成員、專案都由呼叫端傳入，方便測試，也方便手機新增面板 / 命令面板重用。
 */
import { diffDays, formatShortYmd, parseDateText, relativeLabel, weekdayLabel } from './dates.ts';

export type QuickMember = { id: number; username: string; displayName: string };
export type QuickProject = { id: number; name: string };

export type QuickMatch<T> = {
  /** 使用者打的原文（含 @ / #） */
  raw: string;
  /** 去掉符號、正規化後的比對字串 */
  query: string;
  /** 符合的對象；超過一個表示不唯一 */
  candidates: T[];
  /** 唯一符合、或使用者已從候選點選的對象；不唯一且未點選時為 null */
  picked: T | null;
};

export type QuickParseResult = {
  /** 剝掉兩端指令後的標題（可能是空字串） */
  title: string;
  date: { raw: string; value: string } | null;
  assignee: QuickMatch<QuickMember> | null;
  project: QuickMatch<QuickProject> | null;
  /** 寫了 @ / # 但對不到任何人 / 專案：留在標題，畫面可提示 */
  unmatched: { kind: 'assignee' | 'project'; raw: string; query: string }[];
};

export type QuickParseContext = {
  /** 今天（YYYY-MM-DD，本地日期） */
  today: string;
  /** 可指派的成員（呼叫端先濾掉停用者） */
  members: readonly QuickMember[];
  /** 可用的專案（呼叫端先濾掉封存的） */
  projects: readonly QuickProject[];
  /** 目前使用者：「@我」「@me」「@自己」指向這個人 */
  meId?: number | null;
  /** 使用者已點掉的那幾段字（原文，例如「明天」「@peer」）：不再解析，留在標題 */
  literal?: Iterable<string>;
  /** 使用者從候選點選的對象 id */
  picks?: { assignee?: number; project?: number };
};

const norm = (s: string) => s.normalize('NFKC').toLowerCase().trim();

/**
 * 在標題裡容易誤判、所以快速新增不當成日期的寫法（日期選擇器本身仍然接受）：
 * 單一字母 t、負的位移（-2）、昨天 / N 天前（很少有人要建一件昨天到期的事）、
 * 沒有年份又用「.」或「-」分隔的數字（3.5、1-2 多半是版本、章節或數量）。
 */
const NOT_A_DATE = /^t$|^-|^昨天$|^yesterday$|前$|^\d{1,2}[-.]\d{1,2}$/;
/** 沒寫年份的月日（12/5、12月5日） */
const YEARLESS = /^\d{1,2}\/\d{1,2}$|^\d{1,2}月\d{1,2}[日號号]?$/;
/** 沒寫年份的月日若已過去超過這麼多天，當作明年（12 月打「1/5」是指明年 1 月） */
const ROLL_FORWARD_DAYS = 92;

/** 一段文字是不是日期；是的話回傳 YYYY-MM-DD */
export function parseQuickDate(token: string, today: string): string | null {
  const s = norm(token);
  if (!s || NOT_A_DATE.test(s)) return null;
  const value = parseDateText(s, today);
  if (!value) return null;
  if (YEARLESS.test(s) && diffDays(value, today) > ROLL_FORWARD_DAYS) {
    const nextYear = parseDateText(s, `${Number(today.slice(0, 4)) + 1}-01-01`);
    if (nextYear) return nextYear;
  }
  return value;
}

/** 依「完全相同 → 開頭相同 → 包含」三層比對，回傳第一個有結果的那一層 */
function tiered<T>(items: readonly T[], query: string, keysOf: (item: T) => string[]): T[] {
  const tests: ((key: string) => boolean)[] = [
    (k) => k === query,
    (k) => k.startsWith(query),
    (k) => k.includes(query),
  ];
  for (const test of tests) {
    const hit = items.filter((item) => keysOf(item).some((k) => test(norm(k))));
    if (hit.length) return hit;
  }
  return [];
}

const SELF_ALIASES = new Set(['我', '自己', 'me']);

/** @人：帳號或顯示名稱（「@晴恩」找得到「張晴恩」） */
export function matchMembers(
  query: string,
  members: readonly QuickMember[],
  meId?: number | null,
): QuickMember[] {
  const q = norm(query);
  if (!q) return [];
  if (meId != null && SELF_ALIASES.has(q)) {
    const me = members.find((m) => m.id === meId);
    if (me) return [me];
  }
  return tiered(members, q, (m) => [m.username, m.displayName]);
}

/** #專案：專案名稱前綴優先（「#國科會」找得到「國科會期末報告」） */
export function matchProjects(query: string, projects: readonly QuickProject[]): QuickProject[] {
  const q = norm(query);
  return q ? tiered(projects, q, (p) => [p.name]) : [];
}

function toMatch<T extends { id: number }>(
  raw: string,
  query: string,
  candidates: T[],
  pick: number | undefined,
): QuickMatch<T> {
  const picked = candidates.length === 1 ? candidates[0]! : (candidates.find((c) => c.id === pick) ?? null);
  return { raw, query, candidates, picked };
}

export function parseQuickAdd(raw: string, ctx: QuickParseContext): QuickParseResult {
  const tokens = [...raw.matchAll(/\S+/gu)].map((m) => ({
    text: m[0],
    start: m.index,
    end: m.index + m[0].length,
  }));
  const literal = new Set(ctx.literal ?? []);
  const out: QuickParseResult = { title: '', date: null, assignee: null, project: null, unmatched: [] };
  const reported = new Set<number>();

  /** 這一段是不是可以剝掉的指令；是的話記到 out 並回傳 true */
  const take = (index: number): boolean => {
    const text = tokens[index]!.text;
    if (literal.has(text)) return false;
    const s = text.normalize('NFKC');
    const sigil = s[0];
    if ((sigil === '@' || sigil === '#') && s.length > 1) {
      const kind = sigil === '@' ? 'assignee' : 'project';
      if (out[kind]) return false;
      const query = norm(s.slice(1));
      if (!query) return false;
      if (kind === 'assignee') {
        const found = matchMembers(query, ctx.members, ctx.meId);
        if (found.length) {
          out.assignee = toMatch(text, query, found, ctx.picks?.assignee);
          return true;
        }
      } else {
        const found = matchProjects(query, ctx.projects);
        if (found.length) {
          out.project = toMatch(text, query, found, ctx.picks?.project);
          return true;
        }
      }
      if (!reported.has(index)) {
        reported.add(index);
        out.unmatched.push({ kind, raw: text, query });
      }
      return false;
    }
    if (out.date) return false;
    const value = parseQuickDate(text, ctx.today);
    if (!value) return false;
    out.date = { raw: text, value };
    return true;
  };

  let lo = 0;
  let hi = tokens.length;
  while (lo < hi && take(lo)) lo++;
  while (hi > lo && take(hi - 1)) hi--;
  out.title = lo < hi ? raw.slice(tokens[lo]!.start, tokens[hi - 1]!.end) : '';
  return out;
}

export type QuickCreatePlan = {
  title: string;
  dueDate: string | null;
  /** 有寫 @人 且唯一才有值；null = 由呼叫端用自己的預設（通常是指派給自己） */
  assignee: QuickMember | null;
  /** 有寫 #專案 且唯一才有值；null = 由呼叫端用自己的預設 */
  project: QuickProject | null;
};

/**
 * 沒有標籤 / 候選介面的入口（命令面板）用：一次給出「會建立成什麼」，不需要使用者再點選。
 * - @ / # 符合好幾個：不猜，那幾個字留在標題。
 * - 剝完之後標題是空的（整句只有「明天」）：整句當標題、什麼都不帶，因為這裡沒有地方可以點掉。
 */
export function planQuickCreate(raw: string, ctx: Omit<QuickParseContext, 'picks'>): QuickCreatePlan {
  const literal = [...(ctx.literal ?? [])];
  let parsed = parseQuickAdd(raw, { ...ctx, literal });
  // 每一輪至少多一段留在標題，段數有限所以一定會停
  for (;;) {
    const pending =
      parsed.assignee && !parsed.assignee.picked
        ? parsed.assignee.raw
        : parsed.project && !parsed.project.picked
          ? parsed.project.raw
          : null;
    if (pending == null || literal.includes(pending)) break;
    literal.push(pending);
    parsed = parseQuickAdd(raw, { ...ctx, literal });
  }
  if (!parsed.title.trim()) return { title: raw.trim(), dueDate: null, assignee: null, project: null };
  return {
    title: parsed.title,
    dueDate: parsed.date?.value ?? null,
    assignee: parsed.assignee?.picked ?? null,
    project: parsed.project?.picked ?? null,
  };
}

/** 到期標籤的文字：「明天 12/03」「週五 12/11」「週一 2027/01/05」 */
export function dueChipText(value: string, today: string): string {
  const n = diffDays(today, value);
  const word = n >= -1 && n <= 2 ? relativeLabel(value, today) : weekdayLabel(value);
  return `${word} ${formatShortYmd(value, today)}`;
}

// ── 專案預設 ─────────────────────────────────

export type DefaultProjectSource = 'context' | 'filter' | 'last';

/**
 * 沒有打 #專案 時要帶入哪個專案：
 * 1. 呼叫端指定的（清單群組、看板欄）
 * 2. 目前頁面的專案篩選（只選一個就用它；選了好幾個時優先用其中「上次使用的」，否則第一個）
 * 3. 上次用快速新增建立任務的專案（還存在、未封存才算）
 * 都沒有回傳 null（由後端給預設專案，等同原本的行為）。
 */
export function pickDefaultProject(opts: {
  contextProjectId?: number;
  filterProjectIds: readonly number[];
  lastProjectId: number | null;
  /** 目前可用（未封存）的專案 id；還沒載入時傳 null，不做存在檢查 */
  availableIds: ReadonlySet<number> | null;
}): { id: number; source: DefaultProjectSource } | null {
  const { contextProjectId, filterProjectIds, lastProjectId, availableIds } = opts;
  if (contextProjectId !== undefined) return { id: contextProjectId, source: 'context' };
  const last =
    lastProjectId != null && (!availableIds || availableIds.has(lastProjectId)) ? lastProjectId : null;
  if (filterProjectIds.length) {
    const id = last != null && filterProjectIds.includes(last) ? last : filterProjectIds[0]!;
    return { id, source: 'filter' };
  }
  return last != null ? { id: last, source: 'last' } : null;
}

/** localStorage：上次用快速新增建立任務的專案 */
export const LAST_PROJECT_KEY = 'ts.quickadd.lastProject';

export function parseStoredProjectId(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
