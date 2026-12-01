/**
 * 依賴 / 延遲鏈的顯示文案（純函式，方便單元測試）。
 * 語氣原則（docs/product-principles.md、docs/design/delay-link.md §語氣）：中性、緩和，
 * 用「等待中」「前置任務」「預計延後」，不指責個人、不用紅色警示。
 */

export type DelayInfo = {
  isBlocked?: boolean;
  delayDays: number | null;
  projectedEnd: string | null;
  unknownBlockerDate?: boolean;
};

/** YYYY-MM-DD → 12/20（不同年份時 2027/01/03） */
export function shortDate(date: string | null | undefined, today?: string): string {
  if (!date) return '';
  const [y, m, d] = date.split('-');
  if (today && today.slice(0, 4) !== y) return `${y}/${m}/${d}`;
  return `${m}/${d}`;
}

/** 任務詳情依賴列的延後說明 */
export function delayPhrase(p: DelayInfo, today?: string): string {
  if (p.unknownBlockerDate) return '對方尚未排程';
  if (p.delayDays != null && p.delayDays > 0)
    return `預計延後 ${p.delayDays} 天（到 ${shortDate(p.projectedEnd, today)}）`;
  if (p.delayDays === 0) return '預計可如期';
  if (p.projectedEnd) return `預計 ${shortDate(p.projectedEnd, today)} 完成`;
  return '';
}

/** 看板卡片底部的徽章文字（被擋住時） */
export function blockedBadgeText(p: DelayInfo, today?: string): string {
  if (p.delayDays != null && p.delayDays > 0 && p.projectedEnd)
    return `等待中 · 預計延後 ${p.delayDays} 天 → ${shortDate(p.projectedEnd, today)}`;
  return '等待中';
}

/** 被擋住卡片的 Tooltip 說明 */
export function blockedTooltip(
  p: DelayInfo & { blockedByCount: number; dueDate?: string | null },
  today?: string,
): string {
  const head = `正在等待 ${p.blockedByCount} 個前置任務完成`;
  if (p.delayDays == null || !p.projectedEnd) {
    return p.projectedEnd
      ? `${head}。依前置任務的時程，預計 ${shortDate(p.projectedEnd, today)} 完成`
      : `${head}`;
  }
  if (p.delayDays === 0) return `${head}。依前置任務的時程，仍可在到期日前完成`;
  return `${head}。依前置任務的時程，預計 ${shortDate(p.projectedEnd, today)} 完成（原定 ${shortDate(p.dueDate, today)}）`;
}

export const blocksBadgeText = (n: number) => `擋住 ${n}`;
export const blocksTooltip = (n: number) => `完成後，有 ${n} 個任務可以開始`;

export type NodeBadge = { tone: 'warning' | 'success' | 'neutral'; text: string; label: string };

/** 延遲鏈節點的延後徽章 */
export function nodeBadge(
  n: { isDone: boolean; delayDays: number | null; projectedEnd: string | null; unknownBlockerDate: boolean },
  today?: string,
): NodeBadge {
  if (n.isDone) return { tone: 'neutral', text: '已完成', label: '已完成' };
  if (n.unknownBlockerDate)
    return { tone: 'neutral', text: '待排程', label: '前置任務尚未排程，暫時無法推算' };
  if (n.delayDays != null && n.delayDays > 0)
    return { tone: 'warning', text: `+${n.delayDays} 天`, label: `預計延後 ${n.delayDays} 天` };
  if (n.delayDays === 0) return { tone: 'success', text: '準時', label: '預計可如期完成' };
  if (n.projectedEnd)
    return {
      tone: 'neutral',
      text: `預計 ${shortDate(n.projectedEnd, today)}`,
      label: '沒有到期日，僅顯示預計完成日',
    };
  return { tone: 'neutral', text: '待排程', label: '尚未設定日期' };
}

/** 延遲鏈頁頂部摘要 */
export function chainsSummary(chains: { summary: { maxDelayDays: number } }[]): string {
  if (chains.length === 0) return '目前沒有依賴鏈';
  const max = Math.max(0, ...chains.map((c) => c.summary.maxDelayDays));
  const head = `共 ${chains.length} 條依賴鏈`;
  return max > 0 ? `${head}・最長預計延後 ${max} 天` : `${head}・目前都可如期`;
}

/** 單條鏈的標題說明 */
export function chainCaption(
  s: { nodeCount: number; maxDelayDays: number; finalProjectedEnd: string | null },
  today?: string,
) {
  const parts = [`${s.nodeCount} 個任務`];
  if (s.finalProjectedEnd) parts.push(`預計 ${shortDate(s.finalProjectedEnd, today)} 全部完成`);
  parts.push(s.maxDelayDays > 0 ? `最多延後 ${s.maxDelayDays} 天` : '目前可如期');
  return parts.join('・');
}

export const lagLabel = (lag: number) => (lag > 0 ? `+${lag} 天` : '');

/* ── 甘特圖依賴提示（docs/design/admin-oversight.md §A7） ── */

export type DepPeer = { title: string | null; offscreen: boolean };

function peerList(peers: DepPeer[]): string {
  const named = peers.filter((p) => p.title);
  const shown = named.slice(0, 3).map((p) => `「${p.title}」`);
  const rest = peers.length - shown.length;
  let text = shown.join('、');
  if (rest > 0) text = shown.length ? `${text} 等 ${peers.length} 個任務` : `${peers.length} 個任務`;
  if (peers.some((p) => p.offscreen)) text += '（不在目前畫面）';
  return text;
}

/** 「等待：「A」、「B」」 */
export const ganttWaitingText = (peers: DepPeer[]) => (peers.length ? `等待：${peerList(peers)}` : '');

/** 「完成後可開始：「C」」 */
export const ganttBlocksText = (peers: DepPeer[]) => (peers.length ? `完成後可開始：${peerList(peers)}` : '');

/** 「預計延後 3 天：「A」預計 12/10 完成，這個任務原定 12/8 開始，差 3 天」 */
export function ganttConflictText(
  c: {
    blockerTitle: string | null;
    blockerEnd: string | null;
    planned: string | null;
    shortByDays: number;
    delayDays?: number | null;
  },
  today?: string,
): string {
  const head = c.delayDays != null && c.delayDays > 0 ? `預計延後 ${c.delayDays} 天` : '時程衝突';
  const who = c.blockerTitle ? `「${c.blockerTitle}」` : '前置任務';
  const end = c.blockerEnd ? `預計 ${shortDate(c.blockerEnd, today)} 完成` : '還沒有完成日';
  const planned = c.planned ? `，這個任務原定 ${shortDate(c.planned, today)} 開始` : '';
  return `${head}：${who}${end}${planned}，差 ${c.shortByDays} 天`;
}

/** 長條外的衝突說明：「 · 預計延後 N 天」（沒有延後天數時「 · 時程衝突」） */
export const ganttConflictNote = (delayDays: number | null | undefined) =>
  delayDays != null && delayDays > 0 ? ` · 預計延後 ${delayDays} 天` : ' · 時程衝突';
