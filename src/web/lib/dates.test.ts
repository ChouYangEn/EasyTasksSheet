import { describe, expect, it } from 'vitest';
import {
  addDaysYmd,
  addMonthsYmd,
  diffDays,
  dueAttrs,
  dueState,
  formatLongDate,
  formatShortYmd,
  inclusiveDayCount,
  isCompleteDateText,
  monthMatrix,
  parseDateText,
  parseYmd,
  pastQuickPicks,
  quickPicks,
  rangePicks,
  rangeSummaryText,
  rangeView,
  relativeLabel,
  weekdayLabel,
} from './dates.ts';

// 2026-12-01 是週二
const TODAY = '2026-12-01';

describe('parseYmd / 加減', () => {
  it('只接受真實存在的本地日期', () => {
    expect(parseYmd('2026-02-30')).toBeNull();
    expect(parseYmd('2026-2-3')).toBeNull();
    expect(parseYmd('')).toBeNull();
    const d = parseYmd('2026-12-05')!;
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 11, 5, 0]);
  });
  it('跨月、跨年、閏年', () => {
    expect(addDaysYmd('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDaysYmd('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDaysYmd('2026-03-01', -1)).toBe('2026-02-28');
    expect(addMonthsYmd('2026-01-31', 1)).toBe('2026-02-28');
    expect(diffDays('2026-11-28', TODAY)).toBe(3);
  });
});

describe('parseDateText', () => {
  const cases: [string, string | null][] = [
    ['2026-12-05', '2026-12-05'],
    ['2026/12/5', '2026-12-05'],
    ['2026.1.2', '2026-01-02'],
    ['20261205', '2026-12-05'],
    ['12/5', '2026-12-05'],
    ['1-2', '2026-01-02'],
    ['12月25日', '2026-12-25'],
    ['2027年1月3日', '2027-01-03'],
    ['15號', '2026-12-15'],
    ['今天', TODAY],
    ['明天', '2026-12-02'],
    ['後天', '2026-12-03'],
    ['昨天', '2026-11-30'],
    ['tomorrow', '2026-12-02'],
    ['+3', '2026-12-04'],
    ['-1', '2026-11-30'],
    ['+2w', '2026-12-15'],
    ['+1m', '2027-01-01'],
    ['3天後', '2026-12-04'],
    ['2週後', '2026-12-15'],
    ['1個月後', '2027-01-01'],
    ['週五', '2026-12-04'], // 本週五尚未過
    ['週一', '2026-12-07'], // 本週一已過 → 下週一
    ['週二', TODAY], // 今天就是週二
    ['星期日', '2026-12-06'],
    ['本週一', '2026-11-30'],
    ['下週五', '2026-12-11'],
    ['下下週一', '2026-12-14'],
    ['下週', '2026-12-07'],
    ['月底', '2026-12-31'],
    ['  明天 ', '2026-12-02'],
    ['', ''],
    ['2026-02-30', null],
    ['13/40', null],
    ['隨便', null],
  ];
  it.each(cases)('%s → %s', (input, expected) => {
    expect(parseDateText(input, TODAY)).toBe(expected);
  });
  it('完整日期寫法可在輸入時直接套用', () => {
    expect(isCompleteDateText('2026-12-05')).toBe(true);
    expect(isCompleteDateText('2026/12/05')).toBe(true);
    expect(isCompleteDateText('2026-12-0')).toBe(false);
    expect(isCompleteDateText('明天')).toBe(false);
  });
});

describe('顯示', () => {
  it('星期、長格式、短格式、相對說明', () => {
    expect(weekdayLabel('2026-12-05')).toBe('週六');
    expect(formatLongDate('2026-12-05')).toBe('2026/12/05（週六）');
    expect(formatShortYmd('2026-12-05', TODAY)).toBe('12/05');
    expect(formatShortYmd('2027-01-02', TODAY)).toBe('2027/01/02');
    expect(relativeLabel('2026-12-02', TODAY)).toBe('明天');
    expect(relativeLabel('2026-12-11', TODAY)).toBe('10 天後');
    expect(relativeLabel('2026-11-28', TODAY)).toBe('3 天前');
  });
  it('月曆格週一起始、固定 6 週', () => {
    const m = monthMatrix('2026-12-01');
    expect(m).toHaveLength(6);
    expect(m[0]![0]).toBe('2026-11-30'); // 週一
    expect(m[0]![1]).toBe('2026-12-01');
    expect(m[5]![6]).toBe('2027-01-10');
    expect(m.every((w) => w.length === 7)).toBe(true);
  });
  it('快捷選項', () => {
    expect(quickPicks(TODAY)).toEqual([
      { label: '今天', value: TODAY },
      { label: '明天', value: '2026-12-02' },
      { label: '下週一', value: '2026-12-07' },
      { label: '一週後', value: '2026-12-08' },
    ]);
  });
});

describe('到期日語意', () => {
  it('逾期 / 今天到期 / 一般；已完成不標', () => {
    expect(dueState('2026-11-28', false, TODAY)).toEqual({ tone: 'overdue', days: 3 });
    expect(dueState(TODAY, false, TODAY)).toEqual({ tone: 'today', days: 0 });
    expect(dueState('2026-12-02', false, TODAY).tone).toBe('normal');
    expect(dueState('2026-11-28', true, TODAY).tone).toBe('normal');
    expect(dueState(TODAY, true, TODAY).tone).toBe('normal');
    expect(dueState(null, false, TODAY).tone).toBe('normal');
  });
  it('dueAttrs 給 className / data-due / 說明', () => {
    expect(dueAttrs('2026-11-28', false, TODAY)).toEqual({
      className: 'ui-due',
      'data-due': 'overdue',
      title: '已逾期 3 天',
      note: '已逾期 3 天',
    });
    expect(dueAttrs(TODAY, false, TODAY).note).toBe('今天到期');
    expect(dueAttrs('2026-12-09', false, TODAY).title).toBeUndefined();
  });
});

describe('區間（開始 ↔ 結束）', () => {
  it('rangeView：沒有候選時是已存的區間；候選代入正在編輯的一端', () => {
    expect(rangeView('end', '2026-12-05', '2026-12-12')).toEqual({
      start: '2026-12-05',
      end: '2026-12-12',
      valid: true,
      preview: false,
    });
    // 編輯結束日，滑鼠停在 12/15 → 預覽 12/05 ~ 12/15
    expect(rangeView('end', '2026-12-05', '2026-12-12', '2026-12-15')).toEqual({
      start: '2026-12-05',
      end: '2026-12-15',
      valid: true,
      preview: true,
    });
    // 編輯開始日
    expect(rangeView('start', '2026-12-05', '2026-12-12', '2026-12-01')).toMatchObject({
      start: '2026-12-01',
      end: '2026-12-12',
      preview: true,
    });
    // 候選就是目前的值：不算預覽
    expect(rangeView('end', '2026-12-05', '2026-12-12', '2026-12-12').preview).toBe(false);
    // 另一端還沒設定：候選成為單獨一端，畫不出色帶
    expect(rangeView('end', undefined, undefined, '2026-12-15')).toEqual({
      start: '',
      end: '2026-12-15',
      valid: false,
      preview: true,
    });
    // 順序顛倒（打字可以打出早於開始日的結束日）
    expect(rangeView('end', '2026-12-05', '2026-12-12', '2026-12-01').valid).toBe(false);
    // 沒有指定哪一端：不預覽
    expect(rangeView(undefined, '2026-12-05', '2026-12-12', '2026-12-20')).toMatchObject({
      end: '2026-12-12',
      preview: false,
    });
  });
  it('天數含頭尾；跨月、跨年、同一天', () => {
    expect(inclusiveDayCount('2026-12-05', '2026-12-12')).toBe(8);
    expect(inclusiveDayCount('2026-12-05', '2026-12-05')).toBe(1);
    expect(inclusiveDayCount('2026-12-28', '2027-01-03')).toBe(7);
    expect(inclusiveDayCount('2028-02-28', '2028-03-01')).toBe(3); // 閏年
    expect(inclusiveDayCount('2026-12-12', '2026-12-05')).toBeNull();
    expect(inclusiveDayCount('', '2026-12-05')).toBeNull();
  });
  it('摘要文字', () => {
    expect(rangeSummaryText('2026-12-05', '2026-12-12')).toBe('2026-12-05（六）→ 2026-12-12（六）· 8 天');
    expect(rangeSummaryText('', '2026-12-12')).toBe('未設定 → 2026-12-12（六）');
    expect(rangeSummaryText('2026-12-05', '')).toBe('2026-12-05（六）→ 未設定');
    expect(rangeSummaryText('2026-12-12', '2026-12-05')).toBe(
      '2026-12-12（六）→ 2026-12-05（六）· 結束早於開始',
    );
  });
  it('快捷區間：週一起始的整週、整月；回顧用的近 7 天含今天', () => {
    expect(rangePicks(TODAY, 'upcoming')).toEqual([
      { label: '本週', start: '2026-11-30', end: '2026-12-06' },
      { label: '下週', start: '2026-12-07', end: '2026-12-13' },
      { label: '本月', start: '2026-12-01', end: '2026-12-31' },
      { label: '下個月', start: '2027-01-01', end: '2027-01-31' },
    ]);
    expect(rangePicks(TODAY, 'past')).toEqual([
      { label: '近 7 天', start: '2026-11-25', end: '2026-12-01' },
      { label: '本週', start: '2026-11-30', end: '2026-12-06' },
      { label: '上週', start: '2026-11-23', end: '2026-11-29' },
      { label: '本月', start: '2026-12-01', end: '2026-12-31' },
    ]);
    // 週日當天：本週仍是週一 ~ 當天
    expect(rangePicks('2026-12-06', 'upcoming')[0]).toEqual({
      label: '本週',
      start: '2026-11-30',
      end: '2026-12-06',
    });
    // 月底往下個月：2 月不會溢位
    expect(rangePicks('2027-01-31', 'upcoming')[3]).toEqual({
      label: '下個月',
      start: '2027-02-01',
      end: '2027-02-28',
    });
  });
  it('回顧用的快捷日期', () => {
    expect(pastQuickPicks(TODAY)).toEqual([
      { label: '今天', value: '2026-12-01' },
      { label: '昨天', value: '2026-11-30' },
      { label: '一週前', value: '2026-11-24' },
      { label: '一個月前', value: '2026-11-01' },
    ]);
  });
});
