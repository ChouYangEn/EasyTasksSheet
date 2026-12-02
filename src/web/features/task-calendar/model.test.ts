import { describe, expect, it } from 'vitest';
import {
  containsDay,
  dateUndoLabel,
  dragPatch,
  keyboardDelta,
  layoutWeeks,
  rangeTitle,
  schedulePatch,
  shiftAnchor,
  spanText,
  taskSpan,
  tasksOnDay,
  visibleRange,
  visibleWeek,
  weekStartOf,
  type DatedTask,
} from './model.ts';

const t = (id: number, startDate: string | null, dueDate: string | null): DatedTask => ({
  id,
  startDate,
  dueDate,
});

describe('可見範圍', () => {
  it('週一起始', () => {
    expect(weekStartOf('2026-12-02')).toBe('2026-11-30'); // 週三
    expect(weekStartOf('2026-11-30')).toBe('2026-11-30'); // 週一
    expect(weekStartOf('2026-12-06')).toBe('2026-11-30'); // 週日
  });

  it('月檢視涵蓋完整週', () => {
    const r = visibleRange('month', '2026-12-15');
    expect(r.start).toBe('2026-11-30');
    expect(r.end).toBe('2027-01-03');
    expect(r.weeks).toEqual(['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
    expect(r.month).toBe('2026-12');
  });

  it('2021 年 2 月剛好 4 週、2026 年 8 月 6 週', () => {
    expect(visibleRange('month', '2021-02-10').weeks).toHaveLength(4);
    expect(visibleRange('month', '2026-08-01').weeks).toHaveLength(6);
  });

  it('週檢視', () => {
    const r = visibleRange('week', '2026-12-31');
    expect(r).toEqual({ start: '2026-12-28', end: '2027-01-03', weeks: ['2026-12-28'], month: null });
    expect(rangeTitle('week', r)).toBe('2026/12/28 – 2027/1/3');
    expect(rangeTitle('week', visibleRange('week', '2026-12-02'))).toBe('2026 年 11/30 – 12/6');
    expect(rangeTitle('month', visibleRange('month', '2026-12-02'))).toBe('2026 年 12 月');
  });

  it('上一 / 下一期間', () => {
    expect(shiftAnchor('month', '2026-01-31', 1)).toBe('2026-02-01');
    expect(shiftAnchor('month', '2026-01-15', -1)).toBe('2025-12-01');
    expect(shiftAnchor('week', '2026-12-30', 1)).toBe('2027-01-06');
  });

  it('今天是否在期間內', () => {
    expect(containsDay(visibleRange('month', '2026-12-01'), '2026-11-30')).toBe(false); // 格子內但不是本月
    expect(containsDay(visibleRange('month', '2026-12-01'), '2026-12-31')).toBe(true);
    expect(containsDay(visibleRange('week', '2026-12-01'), '2026-11-30')).toBe(true);
  });
});

describe('任務日期區間', () => {
  it('四種日期組合', () => {
    expect(taskSpan(t(1, '2026-12-01', '2026-12-05'))).toEqual({
      start: '2026-12-01',
      end: '2026-12-05',
      kind: 'range',
    });
    expect(taskSpan(t(1, null, '2026-12-05'))).toEqual({
      start: '2026-12-05',
      end: '2026-12-05',
      kind: 'due',
    });
    expect(taskSpan(t(1, '2026-12-01', null))).toEqual({
      start: '2026-12-01',
      end: '2026-12-01',
      kind: 'start',
    });
    expect(taskSpan(t(1, null, null))).toBeNull();
  });
  it('到期日早於開始日：取兩者的先後', () => {
    expect(taskSpan(t(1, '2026-12-09', '2026-12-05'))).toEqual({
      start: '2026-12-05',
      end: '2026-12-09',
      kind: 'range',
    });
  });
  it('文案', () => {
    expect(spanText(taskSpan(t(1, '2026-12-01', '2026-12-05'))!)).toBe('12/1 – 12/5');
    expect(spanText(taskSpan(t(1, null, '2026-12-05'))!)).toBe('12/5 到期');
    expect(spanText(taskSpan(t(1, '2026-12-01', null))!)).toBe('12/1 開始');
    expect(dateUndoLabel('X', t(1, '2026-12-01', '2026-12-01'))).toBe('改『X』的日期（12/1）');
  });
});

describe('每週切段與堆疊', () => {
  const weeks = visibleRange('month', '2026-12-01').weeks; // 11/30 起 5 週

  it('跨週色條切成多段，端點標示是否延續', () => {
    const [w1, w2, w3] = layoutWeeks([t(1, '2026-12-03', '2026-12-16')], weeks);
    expect(w1!.segments).toMatchObject([{ col: 3, len: 4, continuesBefore: false, continuesAfter: true }]);
    expect(w2!.segments).toMatchObject([{ col: 0, len: 7, continuesBefore: true, continuesAfter: true }]);
    expect(w3!.segments).toMatchObject([{ col: 0, len: 3, continuesBefore: true, continuesAfter: false }]);
  });

  it('範圍外的部分被裁掉', () => {
    const [w1] = layoutWeeks([t(1, '2026-11-01', '2026-12-01')], weeks);
    expect(w1!.segments).toMatchObject([{ col: 0, len: 2, continuesBefore: true, continuesAfter: false }]);
  });

  it('只計算可見範圍：範圍外的任務不出現', () => {
    const many = Array.from({ length: 500 }, (_, i) => t(i + 10, '2027-03-01', '2027-03-05'));
    const out = layoutWeeks([...many, t(1, null, '2026-12-02')], weeks);
    expect(out.flatMap((w) => w.segments).map((s) => s.task.id)).toEqual([1]);
  });

  it('同格多條時堆疊；不重疊的可共用一層', () => {
    const [w] = layoutWeeks(
      [
        t(1, '2026-12-01', '2026-12-03'), // 週二–週四
        t(2, null, '2026-12-02'), // 週三
        t(3, '2026-12-04', '2026-12-05'), // 週五–週六：可放回第 0 層
        t(4, '2026-11-30', '2026-12-06'), // 整週最長、最早 → 第 0 層
      ],
      weeks,
    );
    const lane = Object.fromEntries(w!.segments.map((s) => [s.task.id, s.lane]));
    expect(lane).toEqual({ 4: 0, 1: 1, 2: 2, 3: 1 });
    expect(w!.laneCount).toBe(3);
  });

  it('同一天開始：較長的在上，再依 id', () => {
    const [w] = layoutWeeks(
      [t(2, null, '2026-12-01'), t(1, '2026-12-01', '2026-12-02'), t(3, null, '2026-12-01')],
      weeks,
    );
    expect(w!.segments.map((s) => [s.task.id, s.lane])).toEqual([
      [1, 0],
      [2, 1],
      [3, 2],
    ]);
  });

  it('超過層數：保留最後一層放「+N 更多」並算出各天收起的件數', () => {
    const tasks = [
      t(1, '2026-11-30', '2026-12-06'),
      t(2, null, '2026-12-01'),
      t(3, null, '2026-12-01'),
      t(4, '2026-12-01', '2026-12-02'),
      t(5, null, '2026-12-05'),
    ];
    const [w] = layoutWeeks(tasks, weeks);
    expect(w!.laneCount).toBe(4);
    const v = visibleWeek(w!, 3);
    expect(v.rows).toBe(3);
    expect(v.shown.map((s) => s.task.id).sort()).toEqual([1, 4, 5]);
    // 12/01（週二）：2、3 收起來；12/02（週三）沒有收起的（4 在第 1 層）
    expect(v.hidden).toEqual([0, 2, 0, 0, 0, 0, 0]);
    expect(tasksOnDay(w!, 1).map((x) => x.id)).toEqual([1, 4, 2, 3]);
  });

  it('沒有超過或不限層數：全部顯示', () => {
    const [w] = layoutWeeks([t(1, null, '2026-12-01'), t(2, null, '2026-12-01')], weeks);
    expect(visibleWeek(w!, 2)).toMatchObject({ rows: 2, hidden: [0, 0, 0, 0, 0, 0, 0] });
    expect(visibleWeek(w!, null).shown).toHaveLength(2);
  });
});

describe('拖曳日期換算', () => {
  const range = t(1, '2026-12-01', '2026-12-05');

  it('拖整條：平移開始與到期日，保持長度', () => {
    expect(dragPatch(range, 'move', 3)).toEqual({ startDate: '2026-12-04', dueDate: '2026-12-08' });
    expect(dragPatch(range, 'move', -2)).toEqual({ startDate: '2026-11-29', dueDate: '2026-12-03' });
    expect(dragPatch(range, 'move', 0)).toEqual({});
  });

  it('跨月 / 跨年', () => {
    expect(dragPatch(t(1, '2026-12-30', '2026-12-31'), 'move', 3)).toEqual({
      startDate: '2027-01-02',
      dueDate: '2027-01-03',
    });
  });

  it('拖右端改到期日，不早於開始日', () => {
    expect(dragPatch(range, 'end', 2)).toEqual({ dueDate: '2026-12-07' });
    expect(dragPatch(range, 'end', -10)).toEqual({ dueDate: '2026-12-01' });
  });

  it('拖左端改開始日，不晚於到期日', () => {
    expect(dragPatch(range, 'start', -1)).toEqual({ startDate: '2026-11-30' });
    expect(dragPatch(range, 'start', 9)).toEqual({ startDate: '2026-12-05' });
  });

  it('只有到期日的卡片：拖曳 = 改到期日；拖左端補上開始日', () => {
    const due = t(1, null, '2026-12-05');
    expect(dragPatch(due, 'move', 1)).toEqual({ dueDate: '2026-12-06' });
    expect(dragPatch(due, 'start', -2)).toEqual({ startDate: '2026-12-03' });
  });

  it('只有開始日的卡片：拖曳 = 改開始日；拖右端補上到期日', () => {
    const start = t(1, '2026-12-01', null);
    expect(dragPatch(start, 'move', 1)).toEqual({ startDate: '2026-12-02' });
    expect(dragPatch(start, 'end', 3)).toEqual({ dueDate: '2026-12-04' });
  });

  it('顛倒的日期拖端點時一併修正', () => {
    expect(dragPatch(t(1, '2026-12-09', '2026-12-05'), 'end', 1)).toEqual({
      startDate: '2026-12-05',
      dueDate: '2026-12-10',
    });
  });

  it('未排程拖進某天 = 設定到期日；鍵盤位移', () => {
    expect(schedulePatch('2026-12-24')).toEqual({ dueDate: '2026-12-24' });
    expect(keyboardDelta('ArrowRight')).toBe(1);
    expect(keyboardDelta('ArrowUp')).toBe(-7);
    expect(keyboardDelta('Enter')).toBe(0);
  });
});
