import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Calendar, DateInput, DatePanel } from './DatePicker.tsx';
import { DueDate } from './DueDate.tsx';

const TODAY = '2026-12-01';
const noop = () => {};

/** 解析 markup 中所有日期格的 data-date 與屬性（node 環境沒有 DOM，以字串檢查結構） */
function cells(html: string) {
  return [...html.matchAll(/<button[^>]*role="gridcell"[^>]*>/g)].map((m) => {
    const tag = m[0];
    const attr = (name: string) => new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1];
    return {
      date: attr('data-date')!,
      cls: attr('class')!,
      selected: attr('aria-selected'),
      current: attr('aria-current'),
      disabled: attr('aria-disabled'),
      tabIndex: attr('tabindex'),
      label: attr('aria-label'),
    };
  });
}

describe('Calendar', () => {
  it('週一起始、42 格，今天 / 選取 / 週末 / 月外標示', () => {
    const html = renderToStaticMarkup(<Calendar value="2026-12-05" today={TODAY} onPick={noop} />);
    expect(html).toContain('2026 年 12 月');
    const headers = [...html.matchAll(/role="columnheader"[^>]*>(.)</g)].map((m) => m[1]);
    expect(headers).toEqual(['一', '二', '三', '四', '五', '六', '日']);
    const cs = cells(html);
    expect(cs).toHaveLength(42);
    expect(cs[0]!.date).toBe('2026-11-30');
    expect(cs[0]!.cls).toContain('is-outside');
    const today = cs.find((c) => c.date === TODAY)!;
    expect(today.current).toBe('date');
    expect(today.cls).toContain('is-today');
    expect(today.label).toBe('2026/12/01 週二（今天）');
    const sel = cs.find((c) => c.date === '2026-12-05')!;
    expect(sel.selected).toBe('true');
    expect(sel.cls).toContain('is-weekend');
    // roving tabindex：只有選取的日期可 Tab 進入
    expect(cs.filter((c) => c.tabIndex === '0').map((c) => c.date)).toEqual(['2026-12-05']);
  });

  it('min / max 以外不可點；區間標示', () => {
    const html = renderToStaticMarkup(
      <Calendar
        value="2026-12-10"
        today={TODAY}
        min="2026-12-03"
        max="2026-12-20"
        rangeStart="2026-12-03"
        rangeEnd="2026-12-10"
        onPick={noop}
      />,
    );
    const cs = cells(html);
    const by = (d: string) => cs.find((c) => c.date === d)!;
    expect(by('2026-12-02').disabled).toBe('true');
    expect(by('2026-12-21').disabled).toBe('true');
    expect(by('2026-12-03').disabled).toBeUndefined();
    expect(by('2026-12-05').cls).toContain('is-in-range');
    expect(by('2026-12-03').cls).toContain('is-range-edge');
    expect(by('2026-12-11').cls).not.toContain('is-in-range');
  });

  it('區間兩端各自標示（起點 / 終點），中間是連續色帶；只有一端時仍標出那一端', () => {
    const html = renderToStaticMarkup(
      <Calendar
        value="2026-12-12"
        today={TODAY}
        rangeStart="2026-12-05"
        rangeEnd="2026-12-12"
        rangePart="end"
        onPick={noop}
      />,
    );
    const cs = cells(html);
    const by = (d: string) => cs.find((c) => c.date === d)!;
    expect(by('2026-12-05').cls).toContain('is-range-start');
    expect(by('2026-12-05').cls).not.toContain('is-range-end');
    expect(by('2026-12-12').cls).toContain('is-range-end');
    expect(by('2026-12-12').cls).toContain('is-selected');
    expect(cs.filter((c) => c.cls.includes('is-in-range')).map((c) => c.date)).toEqual([
      '2026-12-05',
      '2026-12-06',
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
    ]);
    expect(html).not.toContain('is-previewing');

    const single = cells(
      renderToStaticMarkup(
        <Calendar value="" today={TODAY} rangeStart="2026-12-05" rangePart="end" onPick={noop} />,
      ),
    );
    expect(single.find((c) => c.date === '2026-12-05')!.cls).toContain('is-range-edge');
    expect(single.some((c) => c.cls.includes('is-in-range'))).toBe(false);
  });

  it('打字解析出的日期代入正在編輯的一端：色帶延伸到預覽日，原本的值不再是端點', () => {
    const html = renderToStaticMarkup(
      <Calendar
        value="2026-12-12"
        today={TODAY}
        rangeStart="2026-12-05"
        rangeEnd="2026-12-12"
        rangePart="end"
        preview="2026-12-15"
        onPick={noop}
      />,
    );
    expect(html).toContain('is-previewing');
    const cs = cells(html);
    const by = (d: string) => cs.find((c) => c.date === d)!;
    expect(by('2026-12-15').cls).toContain('is-preview');
    expect(by('2026-12-15').cls).toContain('is-range-end');
    expect(by('2026-12-14').cls).toContain('is-in-range');
    expect(by('2026-12-12').cls).toContain('is-selected');
    expect(by('2026-12-12').cls).not.toContain('is-range-edge');
    expect(by('2026-12-16').cls).not.toContain('is-in-range');
  });

  it('不在本月時出現「回今天」', () => {
    expect(renderToStaticMarkup(<Calendar value="" today={TODAY} onPick={noop} />)).not.toContain('回今天');
    expect(renderToStaticMarkup(<Calendar value="2027-03-15" today={TODAY} onPick={noop} />)).toContain(
      '回今天',
    );
  });

  it('沒有值時從今天的月份開始', () => {
    const html = renderToStaticMarkup(<Calendar value="" today="2027-03-15" onPick={noop} />);
    expect(html).toContain('2027 年 3 月');
    expect(cells(html).filter((c) => c.tabIndex === '0')[0]!.date).toBe('2027-03-15');
  });
});

describe('DatePanel', () => {
  it('快捷選項、清除、文字輸入的可及名稱', () => {
    const html = renderToStaticMarkup(
      <DatePanel value="2026-12-02" today={TODAY} inputLabel="到期日" onCommit={noop} />,
    );
    expect(html).toContain('aria-label="到期日"');
    for (const l of ['今天', '明天', '下週一', '一週後']) expect(html).toContain(`>${l}<`);
    expect(html).toMatch(/aria-pressed="true"[^>]*>明天/);
    expect(html).toContain('清除日期');
    expect(html).toContain('aria-label="快捷日期"');
  });
  it('超出 min 的快捷選項停用；沒有值時清除停用', () => {
    const html = renderToStaticMarkup(<DatePanel value="" today={TODAY} min="2026-12-05" onCommit={noop} />);
    expect(html).toMatch(/disabled=""[^>]*>今天/);
    expect(html).toMatch(/class="ui-datepanel-clear" disabled=""/);
  });
});

describe('DatePanel 區間', () => {
  it('成對欄位顯示「開始 → 結束 · N 天」摘要，標出正在編輯的一端', () => {
    const html = renderToStaticMarkup(
      <DatePanel
        value="2026-12-12"
        today={TODAY}
        rangeStart="2026-12-05"
        rangeEnd="2026-12-12"
        rangePart="end"
        onCommit={noop}
      />,
    );
    expect(html).toContain('aria-label="區間：2026-12-05（六）→ 2026-12-12（六）· 8 天"');
    expect(html).toMatch(/class="ui-datepanel-range-side is-editing" data-part="end"/);
    expect(html).toContain('>8 天<');
    // 另一端未設定
    const half = renderToStaticMarkup(
      <DatePanel value="" today={TODAY} rangeStart="2026-12-05" rangePart="end" onCommit={noop} />,
    );
    expect(half).toContain('aria-label="區間：2026-12-05（六）→ 未設定"');
    // 單一日期欄位沒有摘要
    expect(
      renderToStaticMarkup(<DatePanel value="2026-12-12" today={TODAY} onCommit={noop} />),
    ).not.toContain('ui-datepanel-range');
  });
  it('打字預覽會反映在摘要（就地編輯的文字框由面板自己管理，這裡以外部草稿驗證）', () => {
    const html = renderToStaticMarkup(
      <DatePanel
        value="2026-12-12"
        today={TODAY}
        draft="12/15"
        rangeStart="2026-12-05"
        rangeEnd="2026-12-12"
        rangePart="end"
        onCommit={noop}
      />,
    );
    expect(html).toContain('aria-label="區間：2026-12-05（六）→ 2026-12-15（二）· 11 天"');
    expect(html).toContain('data-preview="true"');
  });
  it('快捷選項附日期與星期；可換成自訂選項；快捷區間需同時提供 onRangeCommit', () => {
    const html = renderToStaticMarkup(<DatePanel value="" today={TODAY} onCommit={noop} />);
    expect(html).toContain('12/7 週一'); // 下週一
    expect(html).not.toContain('快捷區間');
    const picks = [
      { label: '本週', start: '2026-11-30', end: '2026-12-06' },
      { label: '下週', start: '2026-12-07', end: '2026-12-13' },
    ];
    const withRanges = renderToStaticMarkup(
      <DatePanel
        value="2026-12-07"
        today={TODAY}
        rangeStart="2026-12-07"
        rangeEnd="2026-12-13"
        rangePart="start"
        quick={[{ label: '昨天', value: '2026-11-30' }]}
        rangePicks={picks}
        onRangeCommit={noop}
        onCommit={noop}
      />,
    );
    expect(withRanges).toContain('aria-label="快捷區間"');
    expect(withRanges).toMatch(/aria-pressed="true"[^>]*>下週</);
    expect(withRanges).toMatch(/aria-pressed="false"[^>]*>本週</);
    expect(withRanges).toContain('>昨天<');
    expect(withRanges).not.toContain('>明天<');
    expect(
      renderToStaticMarkup(<DatePanel value="" today={TODAY} rangePicks={picks} onCommit={noop} />),
    ).not.toContain('快捷區間');
  });
});

describe('DateInput', () => {
  it('文字輸入框（textbox）+ 星期 + 月曆按鈕，帶 label / describedby / invalid', () => {
    const html = renderToStaticMarkup(
      <DateInput
        id="d1"
        aria-describedby="d1-desc"
        invalid
        value="2026-12-05"
        onChange={noop}
        today={TODAY}
      />,
    );
    expect(html).toMatch(/<input[^>]*type="text"/);
    expect(html).toContain('id="d1"');
    expect(html).toContain('aria-describedby="d1-desc"');
    expect(html).toContain('aria-invalid="true"');
    expect(html).toContain('value="2026-12-05"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="開啟日曆"');
    expect(html).toContain('>六<'); // 星期
    expect(html).not.toContain('role="grid"'); // 面板預設關閉
  });
});

describe('DueDate', () => {
  it('逾期 / 今天 / 已完成', () => {
    const od = renderToStaticMarkup(<DueDate date="2026-11-28" today={TODAY} />);
    expect(od).toContain('data-due="overdue"');
    expect(od).toContain('11/28');
    expect(od).toContain('已逾期 3 天');
    const td = renderToStaticMarkup(<DueDate date={TODAY} today={TODAY} format="long" />);
    expect(td).toContain('data-due="today"');
    expect(td).toContain('2026/12/01（週二）');
    expect(td).toContain('今天到期');
    const done = renderToStaticMarkup(<DueDate date="2026-11-28" done today={TODAY} />);
    expect(done).toContain('data-due="normal"');
    expect(done).not.toContain('逾期');
    expect(renderToStaticMarkup(<DueDate date={null} />)).toBe('');
  });
});
