import type { DependencyEdge } from '../../../shared/dependencies.ts';

/*
 * 甘特圖依賴箭頭的幾何（純函式；docs/design/admin-oversight.md §A5）。
 * 起點 = 前置長條右緣、列中線；終點 = 後續長條左緣、列中線。座標相對時間軸左緣 / gantt-body 頂端。
 */

export type DepLine = { id: number; fromId: number; toId: number; state: 'ok' | 'conflict'; d: string };

export type HiddenDeps = Map<number, { waitingFor: number[]; blocks: number[] }>;

/** 線先水平離開長條多少 px 再轉彎 */
export const DEP_GAP = 10;

export function buildDepLines(input: {
  edges: DependencyEdge[];
  /** 目前畫面上的任務列：任務 id → 列索引（含群組列在內的 rows 索引） */
  rowIndex: Map<number, number>;
  /** 任務 id → 長條的 x 與寬（px，相對時間軸左緣；用 barGeometry 的結果，窄長條才會對齊） */
  bars: Map<number, { x: number; w: number }>;
  rowH: number;
}): { lines: DepLine[]; hidden: HiddenDeps } {
  const { edges, rowIndex, bars, rowH } = input;
  const lines: DepLine[] = [];
  const hidden: HiddenDeps = new Map();
  const hide = (taskId: number, key: 'waitingFor' | 'blocks', other: number) => {
    const h = hidden.get(taskId) ?? { waitingFor: [], blocks: [] };
    h[key].push(other);
    hidden.set(taskId, h);
  };
  for (const e of edges) {
    const r1 = rowIndex.get(e.blockerId);
    const r2 = rowIndex.get(e.blockedId);
    const b1 = bars.get(e.blockerId);
    const b2 = bars.get(e.blockedId);
    if (r1 == null || r2 == null || !b1 || !b2) {
      // 另一端在收合的群組、被篩選掉或未排程：記下來給提示文字用
      if (r2 != null) hide(e.blockedId, 'waitingFor', e.blockerId);
      if (r1 != null) hide(e.blockerId, 'blocks', e.blockedId);
      continue;
    }
    if (e.state === 'unknown') continue;
    lines.push({
      id: e.id,
      fromId: e.blockerId,
      toId: e.blockedId,
      state: e.state,
      d: depPath(b1.x + b1.w, r1, b2.x, r2, rowH),
    });
  }
  // 衝突的線畫在上層
  lines.sort((a, b) => (a.state === b.state ? a.id - b.id : a.state === 'ok' ? -1 : 1));
  return { lines, hidden };
}

/** 前置右緣 (x1, 列 r1) → 後續左緣 (x2, 列 r2) 的正交路徑 */
export function depPath(x1: number, r1: number, x2: number, r2: number, rowH: number): string {
  const y1 = r1 * rowH + rowH / 2;
  const y2 = r2 * rowH + rowH / 2;
  const n = (v: number) => Math.round(v * 10) / 10;
  if (x2 - x1 >= 2 * DEP_GAP) return `M ${n(x1)} ${n(y1)} H ${n(x1 + DEP_GAP)} V ${n(y2)} H ${n(x2)}`;
  // 重疊或太近：先往下（上）走到列邊界，再繞回後續長條左側
  const ym = y1 + (y2 >= y1 ? rowH / 2 : -rowH / 2);
  return `M ${n(x1)} ${n(y1)} H ${n(x1 + DEP_GAP)} V ${n(ym)} H ${n(x2 - DEP_GAP)} V ${n(y2)} H ${n(x2)}`;
}
