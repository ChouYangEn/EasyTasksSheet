/**
 * 命令面板（Ctrl+K）的純函式：文字比對與排序、高亮切段、到期提示、可前往的頁面。
 * 不碰 DOM、不打 API（docs/design/ui-b-p6.md）。
 */
import type { Task } from '../../../shared/tasks.ts';
import { diffDays, formatShortYmd } from '../../lib/dates.ts';
import { GOTO_KEYS } from '../../lib/shortcuts.ts';
import type { NavEntry } from '../../shell/nav.ts';
import type { IconName } from '../../ui/Icon.tsx';

/** 任務一組最多列幾筆（其餘以「在清單查看全部」帶過） */
export const TASK_LIMIT = 8;

// ── 文字正規化 ─────────────────────────────────

/**
 * 逐字折疊（全形英數 → 半形、大寫 → 小寫），**長度不變**，所以折疊後的索引可以直接用回原字串（高亮用）。
 * 折疊後長度會改變的字（極少數相容字）保持原樣。
 */
export function fold(text: string | null | undefined): string {
  let out = '';
  for (const ch of text ?? '') {
    const f = ch.normalize('NFKC').toLowerCase();
    out += f.length === ch.length ? f : ch;
  }
  return out;
}

/** 查詢字串：折疊、空白（含全形空白）合併成一個半形空白、去頭尾 */
export function normalizeQuery(q: string | null | undefined): string {
  return fold(q).replace(/\s+/g, ' ').trim();
}

const SEPARATOR = /[\s\-_/\\·•:：;；,，.。、!！?？()（）[\]【】「」『』<>《》#@+＋&|~]/;
const CJK = /[぀-ヿ㐀-鿿豈-﫿]/;
const ALNUM = /[a-z0-9]/;

/** at 是否為「一個詞的開頭」：前一個字是分隔符號，或中文與英數的交界（例如「夾爪PCB」的 P） */
function isWordStart(text: string, at: number): boolean {
  if (at <= 0) return true;
  const prev = text[at - 1]!;
  const cur = text[at]!;
  if (SEPARATOR.test(prev)) return true;
  return (CJK.test(prev) && ALNUM.test(cur)) || (ALNUM.test(prev) && CJK.test(cur));
}

/** 查詢是否全為中日文字（且至少兩個字）：才允許「不連續但順序相同」的縮寫比對，避免英文亂中 */
function isCjkAbbrev(q: string): boolean {
  return q.length >= 2 && [...q].every((ch) => CJK.test(ch));
}

/** text 中依序出現 q 的每個字時，回傳各字的位置；否則 null */
function subsequence(text: string, q: string): number[] | null {
  const at: number[] = [];
  let from = 0;
  for (const ch of q) {
    const i = text.indexOf(ch, from);
    if (i < 0) return null;
    at.push(i);
    from = i + ch.length;
  }
  return at;
}

/**
 * 比對分數（越小越前面；null = 不符合）：
 * 0 完全相同、1 開頭相同、2 某個詞的開頭、3 連續的部分字、4 以空白分開的每個詞都出現、
 * 5 中文縮寫（字不連續但順序相同，例如「夾組」→「夾爪治具組裝」）。
 */
export function matchScore(text: string | null | undefined, query: string | null | undefined): number | null {
  const q = normalizeQuery(query);
  if (!q) return null;
  const t = fold(text);
  if (!t) return null;
  if (t.trim() === q) return 0;
  if (t.startsWith(q)) return 1;
  const at = t.indexOf(q);
  if (at > 0) return isWordStart(t, at) ? 2 : 3;
  const words = q.split(' ');
  if (words.length > 1 && words.every((w) => t.includes(w))) return 4;
  if (isCjkAbbrev(q) && subsequence(t, q)) return 5;
  return null;
}

/** 多個欄位取最好的分數 */
export function bestScore(texts: readonly (string | null | undefined)[], query: string): number | null {
  let best: number | null = null;
  for (const t of texts) {
    const s = matchScore(t, query);
    if (s != null && (best == null || s < best)) best = s;
  }
  return best;
}

// ── 高亮 ───────────────────────────────────────

export type Segment = { text: string; hit: boolean };

/**
 * 高亮切段：先找整段連續相符；找不到再逐詞標；再找不到試中文縮寫（逐字標）。不分大小寫 / 全半形。
 */
export function highlight(text: string | null | undefined, query: string | null | undefined): Segment[] {
  const src = text ?? '';
  const q = normalizeQuery(query);
  if (!q || !src) return [{ text: src, hit: false }];
  const t = fold(src);
  const ranges: [number, number][] = [];
  const whole = t.indexOf(q);
  if (whole >= 0) ranges.push([whole, whole + q.length]);
  else {
    for (const w of q.split(' ')) {
      const at = t.indexOf(w);
      if (at >= 0) ranges.push([at, at + w.length]);
    }
    if (ranges.length === 0 && isCjkAbbrev(q)) {
      for (const at of subsequence(t, q) ?? []) ranges.push([at, at + 1]);
    }
  }
  if (ranges.length === 0) return [{ text: src, hit: false }];
  ranges.sort((a, b) => a[0] - b[0]);
  const out: Segment[] = [];
  let pos = 0;
  for (const [s, e] of ranges) {
    if (s < pos) continue;
    if (s > pos) out.push({ text: src.slice(pos, s), hit: false });
    // 相鄰的命中合併成一段
    const last = out[out.length - 1];
    if (last?.hit && s === pos) last.text += src.slice(s, e);
    else out.push({ text: src.slice(s, e), hit: true });
    pos = e;
  }
  if (pos < src.length) out.push({ text: src.slice(pos), hit: false });
  return out;
}

// ── 任務 ───────────────────────────────────────

/** 「#12」或「12」→ 12；其他 → null */
export function taskIdQuery(q: string | null | undefined): number | null {
  const m = /^#?(\d{1,9})$/.exec(normalizeQuery(q));
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}

export type SearchableTask = Pick<Task, 'id' | 'title' | 'statusId' | 'assigneeId' | 'updatedAt'> & {
  deletedAt?: number | null;
};

export type RankOptions<T> = {
  /** 已完成（done 類別）的狀態 id：同分時排在未完成之後 */
  doneStatusIds?: ReadonlySet<number>;
  /** 登入者：同分時自己負責的排前面 */
  meId?: number | null;
  /** 標題以外可比對的文字（負責人、專案、狀態名稱）：只在「多個詞」時用來補足沒出現在標題的詞 */
  extraText?: (task: T) => string;
  limit?: number;
};

/** 多個詞跨欄位都出現（且至少一個詞在標題裡）時的分數 */
const CROSS_FIELD_SCORE = 6;

/**
 * 單一任務的分數（越小越前面；null = 不符合）：
 * -1 編號完全相同（「#12」或「12」）；0–5 標題比對（見 matchScore）；
 * 6 多個詞分別出現在標題與負責人 / 專案 / 狀態（例如「夾爪 承恩」）。
 */
export function scoreTask<T extends SearchableTask>(
  task: T,
  query: string,
  extraText?: (task: T) => string,
): number | null {
  const q = normalizeQuery(query);
  if (!q) return null;
  if (taskIdQuery(q) === task.id) return -1;
  const s = matchScore(task.title, q);
  if (s != null) return s;
  const words = q.split(' ');
  if (extraText && words.length > 1) {
    const title = fold(task.title);
    const extra = fold(extraText(task));
    if (words.some((w) => title.includes(w)) && words.every((w) => title.includes(w) || extra.includes(w)))
      return CROSS_FIELD_SCORE;
  }
  return null;
}

/**
 * 搜尋並排序任務：分數 → 未完成優先 → 自己負責的優先 → 最近更新的優先。
 * 已刪除與樂觀新增中的暫時列（id < 0）不列。空字串回傳空結果。
 */
export function rankTasks<T extends SearchableTask>(
  tasks: readonly T[] | null | undefined,
  query: string,
  { doneStatusIds, meId = null, extraText, limit = TASK_LIMIT }: RankOptions<T> = {},
): { items: T[]; total: number } {
  if (!normalizeQuery(query)) return { items: [], total: 0 };
  const scored: { task: T; score: number; done: number; mine: number }[] = [];
  for (const task of tasks ?? []) {
    if (task.id <= 0 || task.deletedAt != null) continue;
    const score = scoreTask(task, query, extraText);
    if (score == null) continue;
    scored.push({
      task,
      score,
      done: doneStatusIds?.has(task.statusId) ? 1 : 0,
      mine: meId != null && task.assigneeId === meId ? 0 : 1,
    });
  }
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      a.done - b.done ||
      a.mine - b.mine ||
      b.task.updatedAt - a.task.updatedAt ||
      b.task.id - a.task.id,
  );
  return { items: scored.slice(0, limit).map((x) => x.task), total: scored.length };
}

export type DueHint = { text: string; tone: 'overdue' | 'today' | 'normal' };

/** 到期提示（結果列右側）：逾期 3 天 / 今天到期 / 明天到期 / 5 天後到期 / 12/20 到期；已完成或沒設到期日 → null */
export function dueHint(due: string | null | undefined, done: boolean, today: string): DueHint | null {
  if (!due || done) return null;
  if (due < today) return { text: `逾期 ${diffDays(due, today)} 天`, tone: 'overdue' };
  if (due === today) return { text: '今天到期', tone: 'today' };
  const n = diffDays(today, due);
  if (n === 1) return { text: '明天到期', tone: 'normal' };
  if (n <= 7) return { text: `${n} 天後到期`, tone: 'normal' };
  return { text: `${formatShortYmd(due, today)} 到期`, tone: 'normal' };
}

// ── 前往（頁面） ───────────────────────────────

export type PageItem = {
  key: string;
  label: string;
  /** 路由路徑（不含子路徑前綴） */
  to: string;
  icon: IconName;
  /** 所屬的導覽群組（例如「任務」之下的「看板」） */
  group?: string;
  /** 既有的 G 序列快捷鍵提示，例如「G K」 */
  hint?: string;
};

/** 路徑對應的 G 序列（lib/shortcuts.ts 的 GOTO_KEYS），例如 '/tasks/kanban' → 'G K' */
export function gotoHint(path: string, keys: Record<string, string> = GOTO_KEYS): string | undefined {
  const key = Object.keys(keys).find((k) => keys[k] === path);
  return key ? `G ${key.toUpperCase()}` : undefined;
}

/**
 * 導覽裡沒有、但值得能用鍵盤到達的頁面：延遲鏈（入口在甘特圖頁，不是側欄項目，docs/design/ui-b-p5.md §5）
 * 與使用者選單裡的「個人設定」。其餘頁面一律來自 shell/nav.ts，這裡不另外維護一份。
 */
export const EXTRA_PAGES: readonly Omit<PageItem, 'hint'>[] = [
  { key: 'tasks-delay-link', label: '延遲鏈', to: '/tasks/delay-link', icon: 'link', group: '甘特圖' },
  { key: 'settings', label: '個人設定', to: '/settings', icon: 'user' },
];

/** 登入者看得到這個導覽項目嗎（規則同 Sidebar：anyOf 取代 capability） */
function navVisible(entry: Pick<NavEntry, 'capability' | 'anyOf'>, caps: ReadonlySet<string>): boolean {
  const need = entry.anyOf ?? (entry.capability ? [entry.capability] : []);
  return need.length === 0 || need.some((c) => caps.has(c));
}

/**
 * 由側欄導覽（shell/nav.ts）攤平出可前往的頁面，依權限過濾；有子項目的群組（任務）只列子項目。
 * 同一路徑只列一次。
 */
export function navPages(
  entries: readonly NavEntry[],
  caps: ReadonlySet<string>,
  extra: readonly Omit<PageItem, 'hint'>[] = EXTRA_PAGES,
): PageItem[] {
  const out: PageItem[] = [];
  const seen = new Set<string>();
  const push = (p: Omit<PageItem, 'hint'>) => {
    if (seen.has(p.to)) return;
    seen.add(p.to);
    out.push({ ...p, hint: gotoHint(p.to) });
  };
  for (const e of entries) {
    if (!navVisible(e, caps)) continue;
    if (e.children?.length) {
      for (const c of e.children)
        push({ key: `${e.key}-${c.key}`, label: c.label, to: c.to, icon: e.icon, group: e.label });
    } else push({ key: e.key, label: e.label, to: e.to, icon: e.icon });
  }
  for (const p of extra) push(p);
  return out;
}

/** 頁面的比對分數：名稱、「群組 名稱」、路徑（打英文 kanban / admin 也找得到） */
export function scorePage(page: PageItem, query: string): number | null {
  const byLabel = bestScore([page.label, page.group ? `${page.group} ${page.label}` : null], query);
  if (byLabel != null) return byLabel;
  // 路徑只算部分字，排在名稱相符之後
  return matchScore(page.to.replace(/[/-]+/g, ' ').trim(), query) != null ? 3 : null;
}

/** 空字串 → 全部頁面（維持導覽順序）；否則依分數排序（同分維持導覽順序） */
export function rankPages(
  pages: readonly PageItem[],
  query: string,
): { items: PageItem[]; best: number | null } {
  if (!normalizeQuery(query)) return { items: [...pages], best: null };
  const scored: { page: PageItem; score: number; i: number }[] = [];
  pages.forEach((page, i) => {
    const score = scorePage(page, query);
    if (score != null) scored.push({ page, score, i });
  });
  scored.sort((a, b) => a.score - b.score || a.i - b.i);
  return { items: scored.map((x) => x.page), best: scored[0]?.score ?? null };
}

// ── 其他 ───────────────────────────────────────

/** 「快捷鍵說明」動作的關鍵字（在面板裡打「?」「快捷鍵」「shortcut」「help」都找得到） */
const HELP_KEYWORDS = ['快捷鍵說明', '鍵盤快捷鍵', '說明', 'shortcuts', 'keyboard', 'help'];

/**
 * 輸入是否在找「快捷鍵說明」：空字串、單獨一個 ?，或至少兩個字且是關鍵字的開頭 / 詞的開頭。
 * （單一字母不算，否則打 s、k、h 都會跳出說明。）
 */
export function matchesHelp(query: string): boolean {
  const q = normalizeQuery(query);
  if (!q || q === '?') return true;
  if (q.length < 2) return false;
  const score = bestScore(HELP_KEYWORDS, q);
  return score != null && score <= 2;
}

type NavigatorLike = { platform?: string; userAgent?: string };

/** Mac / iOS 顯示 ⌘，其他顯示 Ctrl */
export function isMacPlatform(
  nav: NavigatorLike | null = typeof navigator !== 'undefined' ? navigator : null,
): boolean {
  return /Mac|iPhone|iPad/i.test(`${nav?.platform ?? ''} ${nav?.userAgent ?? ''}`);
}

export const modKeyLabel = (nav?: NavigatorLike | null): string => (isMacPlatform(nav) ? '⌘' : 'Ctrl');
