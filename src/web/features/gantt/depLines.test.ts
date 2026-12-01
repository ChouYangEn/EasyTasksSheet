import { describe, expect, it } from 'vitest';
import type { DependencyEdge } from '../../../shared/dependencies.ts';
import {
  ganttBlocksText,
  ganttConflictNote,
  ganttConflictText,
  ganttWaitingText,
} from '../delay-link/depText.ts';
import { buildDepLines, depPath } from './depLines.ts';

const edge = (id: number, blockerId: number, blockedId: number, state: DependencyEdge['state'] = 'ok') =>
  ({
    id,
    blockerId,
    blockedId,
    lagDays: 0,
    state,
    blockerEnd: null,
    requiredStart: null,
    shortByDays: state === 'conflict' ? 2 : null,
  }) satisfies DependencyEdge;

describe('depPath', () => {
  it('間距足夠時：水平 → 垂直 → 水平', () => {
    // 列高 40：第 0 列中線 20、第 2 列中線 100
    expect(depPath(100, 0, 160, 2, 40)).toBe('M 100 20 H 110 V 100 H 160');
  });

  it('重疊或太近時繞到列邊界再回到左側', () => {
    expect(depPath(100, 0, 90, 1, 40)).toBe('M 100 20 H 110 V 40 H 80 V 60 H 90');
    // 往上：後續在前置之上
    expect(depPath(100, 3, 105, 1, 40)).toBe('M 100 140 H 110 V 120 H 95 V 60 H 105');
  });
});

describe('buildDepLines', () => {
  const rowIndex = new Map([
    [1, 1],
    [2, 2],
    [3, 4],
  ]);
  const bars = new Map([
    [1, { x: 0, w: 50 }],
    [2, { x: 100, w: 30 }],
    [3, { x: 10, w: 30 }],
  ]);

  it('兩端都在畫面上才畫線；衝突排在後面', () => {
    const { lines } = buildDepLines({
      edges: [edge(5, 1, 3, 'conflict'), edge(6, 1, 2)],
      rowIndex,
      bars,
      rowH: 40,
    });
    expect(lines.map((l) => [l.id, l.state])).toEqual([
      [6, 'ok'],
      [5, 'conflict'],
    ]);
    expect(lines[0]!.d).toBe('M 50 60 H 60 V 100 H 100');
  });

  it('另一端不在畫面時記到 hidden，不畫線', () => {
    const { lines, hidden } = buildDepLines({
      edges: [edge(7, 9, 2), edge(8, 1, 99)],
      rowIndex,
      bars,
      rowH: 40,
    });
    expect(lines).toEqual([]);
    expect(hidden.get(2)).toEqual({ waitingFor: [9], blocks: [] });
    expect(hidden.get(1)).toEqual({ waitingFor: [], blocks: [99] });
  });

  it('unknown 的邊不畫線', () => {
    const { lines, hidden } = buildDepLines({ edges: [edge(9, 1, 2, 'unknown')], rowIndex, bars, rowH: 40 });
    expect(lines).toEqual([]);
    expect(hidden.size).toBe(0);
  });
});

describe('甘特圖依賴提示文字', () => {
  it('列出前置 / 後續任務，超過 3 個改寫「等 N 個任務」', () => {
    const p = (title: string, offscreen = false) => ({ title, offscreen });
    expect(ganttWaitingText([p('A'), p('B')])).toBe('等待：「A」、「B」');
    expect(ganttWaitingText([p('A'), p('B'), p('C'), p('D')])).toBe('等待：「A」、「B」、「C」 等 4 個任務');
    expect(ganttBlocksText([p('C', true)])).toBe('完成後可開始：「C」（不在目前畫面）');
    expect(ganttWaitingText([{ title: null, offscreen: true }])).toBe('等待：1 個任務（不在目前畫面）');
    expect(ganttWaitingText([])).toBe('');
  });

  it('衝突說明寫出兩個日期與差距', () => {
    expect(
      ganttConflictText(
        { blockerTitle: 'A', blockerEnd: '2026-12-10', planned: '2026-12-08', shortByDays: 3 },
        '2026-12-01',
      ),
    ).toBe('時程衝突：「A」預計 12/10 完成，這個任務原定 12/08 開始，差 3 天');
    expect(
      ganttConflictText(
        { blockerTitle: 'A', blockerEnd: '2026-12-10', planned: '2026-12-08', shortByDays: 3, delayDays: 3 },
        '2026-12-01',
      ),
    ).toBe('預計延後 3 天：「A」預計 12/10 完成，這個任務原定 12/08 開始，差 3 天');
    expect(ganttConflictNote(3)).toBe(' · 預計延後 3 天');
    expect(ganttConflictNote(null)).toBe(' · 時程衝突');
  });
});
