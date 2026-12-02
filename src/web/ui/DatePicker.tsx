import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { todayString } from '../lib/format.ts';
import {
  addDaysYmd,
  addMonthsYmd,
  formatLongDate,
  inBounds,
  isCompleteDateText,
  isWeekend,
  monthMatrix,
  monthTitle,
  parseDateText,
  parseYmd,
  quickPicks,
  formatRangeDate,
  inclusiveDayCount,
  rangeSummaryText,
  rangeView,
  relativeLabel,
  weekdayLabel,
  WEEKDAY_HEADERS,
  type QuickPick,
  type RangePart,
  type RangePick,
} from '../lib/dates.ts';
import { Icon } from './Icon.tsx';
import './date.css';

/*
 * 全站共用的日期選擇（docs/design/date-picker.md）：
 * - Calendar：週一起始的月曆格，方向鍵 / PageUp / PageDown / Home / End / Enter / T
 * - DatePanel：可選的文字輸入 + 解析預覽 + 快捷選項 + Calendar + 清除（就地編輯的 Popover 內用）
 * - DateInput：表單用的輸入框（可直接打字）+ 月曆按鈕 + 彈出 DatePanel
 * 值一律是本地日期字串 YYYY-MM-DD，'' 表示未設定。
 */

type Bounds = {
  /** 月曆中早於 min 的日期不可點（打字的值仍會送出，交由呼叫端驗證並顯示錯誤） */
  min?: string;
  max?: string;
  /** 區間標示（例如編輯到期日時標出開始日到到期日） */
  rangeStart?: string;
  rangeEnd?: string;
  /**
   * 這個欄位是區間的哪一端。有給時：滑鼠停留 / 鍵盤移動 / 打字會預覽「選這天之後的區間」，
   * 面板上方顯示「開始 → 結束 · N 天」摘要。
   */
  rangePart?: RangePart;
};

// ── Calendar ─────────────────────────────────

export function Calendar({
  value,
  onPick,
  today,
  min,
  max,
  rangeStart,
  rangeEnd,
  rangePart,
  focusOnMount,
  preview,
  onCandidateChange,
}: Bounds & {
  value: string;
  onPick: (v: string) => void;
  today: string;
  focusOnMount?: boolean;
  /** 文字輸入解析出的日期：月曆跟著跳過去並標示 */
  preview?: string;
  /** 候選日期（滑鼠停留或鍵盤焦點所在的可選日期）改變時通知，供面板更新區間摘要 */
  onCandidateChange?: (d: string | null) => void;
}) {
  const initial = preview || value || today;
  const [active, setActive] = useState(initial);
  const [view, setView] = useState(initial.slice(0, 7));
  const [lastPreview, setLastPreview] = useState(preview);
  if (preview !== lastPreview) {
    setLastPreview(preview);
    if (preview) {
      setActive(preview);
      setView(preview.slice(0, 7));
    }
  }
  const gridRef = useRef<HTMLDivElement>(null);
  const wantFocus = useRef(!!focusOnMount);
  // 候選日期：滑鼠停留的那格，其次是鍵盤焦點所在的那格
  const [hover, setHover] = useState<string | null>(null);
  const [gridFocused, setGridFocused] = useState(false);
  const pointed = hover ?? (gridFocused ? active : null);
  const candidate = pointed && inBounds(pointed, min, max) ? pointed : null;
  useEffect(() => {
    onCandidateChange?.(candidate);
  }, [candidate, onCandidateChange]);

  useEffect(() => {
    if (!wantFocus.current) return;
    wantFocus.current = false;
    gridRef.current?.querySelector<HTMLElement>(`[data-date="${active}"]`)?.focus();
  }, [active, view]);

  const move = (next: string) => {
    wantFocus.current = true;
    setHover(null); // 鍵盤移動後，預覽跟著焦點而不是停在原處的滑鼠
    setActive(next);
    setView(next.slice(0, 7));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    let next: string;
    switch (e.key) {
      case 'ArrowLeft':
        next = addDaysYmd(active, -1);
        break;
      case 'ArrowRight':
        next = addDaysYmd(active, 1);
        break;
      case 'ArrowUp':
        next = addDaysYmd(active, -7);
        break;
      case 'ArrowDown':
        next = addDaysYmd(active, 7);
        break;
      case 'PageUp':
        next = e.shiftKey ? addMonthsYmd(active, -12) : addMonthsYmd(active, -1);
        break;
      case 'PageDown':
        next = e.shiftKey ? addMonthsYmd(active, 12) : addMonthsYmd(active, 1);
        break;
      case 'Home': {
        const w = parseYmd(active)!.getDay();
        next = addDaysYmd(active, -((w + 6) % 7));
        break;
      }
      case 'End': {
        const w = parseYmd(active)!.getDay();
        next = addDaysYmd(active, 6 - ((w + 6) % 7));
        break;
      }
      case 't':
      case 'T':
        next = today;
        break;
      case 'Enter':
      case ' ':
        e.preventDefault();
        e.stopPropagation();
        if (inBounds(active, min, max)) onPick(active);
        return;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    move(next);
  };

  const weeks = monthMatrix(`${view}-01`);
  // 區間：有 rangePart 時把候選日期（或打字解析出的日期）代入正在編輯的那一端，即時預覽
  const rv = rangeView(rangePart, rangeStart, rangeEnd, candidate ?? preview);
  const lo = rv.valid ? rv.start : null;
  const hi = rv.valid ? rv.end : null;
  const previewDay = rangePart && rv.preview ? (rangePart === 'start' ? rv.start : rv.end) : null;
  const title = monthTitle(`${view}-01`);
  const stepMonth = (n: number) => {
    const next = addMonthsYmd(`${view}-01`, n);
    setView(next.slice(0, 7));
    setActive((a) => (a.slice(0, 7) === next.slice(0, 7) ? a : next));
  };

  return (
    <div className="ui-cal">
      <div className="ui-cal-head">
        <span className="ui-cal-title" aria-live="polite">
          {title}
        </span>
        {view !== today.slice(0, 7) && (
          <button
            type="button"
            className="ui-cal-today"
            title={formatLongDate(today)}
            onClick={() => {
              setView(today.slice(0, 7));
              setActive(today);
            }}
          >
            回今天
          </button>
        )}
        <button type="button" className="ui-cal-nav" aria-label="上個月" onClick={() => stepMonth(-1)}>
          <Icon name="chevronRight" style={{ transform: 'rotate(180deg)' }} />
        </button>
        <button type="button" className="ui-cal-nav" aria-label="下個月" onClick={() => stepMonth(1)}>
          <Icon name="chevronRight" />
        </button>
      </div>
      <div
        ref={gridRef}
        role="grid"
        aria-label={title}
        className={`ui-cal-grid${previewDay ? ' is-previewing' : ''}`}
        onKeyDown={onKeyDown}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setGridFocused(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setGridFocused(false);
        }}
      >
        <div role="row" className="ui-cal-row">
          {WEEKDAY_HEADERS.map((w, i) => (
            <span key={w} role="columnheader" className={`ui-cal-wd${i >= 5 ? ' is-weekend' : ''}`}>
              {w}
            </span>
          ))}
        </div>
        {weeks.map((week) => (
          <div role="row" className="ui-cal-row" key={week[0]}>
            {week.map((d) => {
              const disabled = !inBounds(d, min, max);
              const cls = [
                'ui-cal-day',
                d.slice(0, 7) !== view && 'is-outside',
                isWeekend(d) && 'is-weekend',
                d === today && 'is-today',
                d === value && 'is-selected',
                ((d === preview && d !== value) || d === previewDay) && 'is-preview',
                lo && d >= lo && d <= hi! && 'is-in-range',
                (d === rv.start || d === rv.end) && 'is-range-edge',
                lo && d === lo && 'is-range-start',
                hi && d === hi && 'is-range-end',
              ]
                .filter(Boolean)
                .join(' ');
              const label = `${d.replaceAll('-', '/')} ${weekdayLabel(d)}${d === today ? '（今天）' : ''}`;
              return (
                <button
                  key={d}
                  type="button"
                  role="gridcell"
                  className={cls}
                  data-date={d}
                  tabIndex={d === active ? 0 : -1}
                  aria-label={label}
                  aria-selected={d === value}
                  aria-current={d === today ? 'date' : undefined}
                  aria-disabled={disabled || undefined}
                  onPointerEnter={() => setHover(d)}
                  onClick={() => {
                    if (disabled) return;
                    setActive(d);
                    onPick(d);
                  }}
                >
                  <span className="ui-cal-num">{Number(d.slice(8))}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── DatePanel ─────────────────────────────────

export type DatePanelProps = Bounds & {
  value: string;
  /** 選定（'' = 清除） */
  onCommit: (v: string) => void;
  today?: string;
  /** 頂部顯示文字輸入框（就地編輯用）；其 aria-label */
  inputLabel?: string;
  /** 由外部輸入框提供的草稿文字（DateInput 用），用於預覽 */
  draft?: string | null;
  clearable?: boolean;
  /** 開啟時焦點直接進月曆（鍵盤開啟） */
  focusCalendar?: boolean;
  footer?: ReactNode;
  /** 快捷選項（預設：今天 / 明天 / 下週一 / 一週後） */
  quick?: QuickPick[];
  /** 一次設定兩端的快捷區間（例如本週、下週、本月）；需同時提供 onRangeCommit */
  rangePicks?: RangePick[];
  onRangeCommit?: (start: string, end: string) => void;
};

/** 區間摘要：「開始 2026-12-05（六）→ 結束 2026-12-12（六）· 8 天」，正在編輯的一端加強顯示 */
function RangeSummary({
  start,
  end,
  part,
  preview,
}: {
  start: string;
  end: string;
  part?: RangePart;
  preview: boolean;
}) {
  const days = inclusiveDayCount(start, end);
  const side = (which: RangePart, v: string) => (
    <span
      className={`ui-datepanel-range-side${part === which ? ' is-editing' : ''}${v ? '' : ' is-empty'}`}
      data-part={which}
    >
      <span className="ui-datepanel-range-cap">{which === 'start' ? '開始' : '結束'}</span>
      <span className="ui-datepanel-range-date">{v ? formatRangeDate(v) : '未設定'}</span>
    </span>
  );
  return (
    <div
      className="ui-datepanel-range"
      role="group"
      aria-label={`區間：${rangeSummaryText(start, end)}`}
      data-preview={preview || undefined}
    >
      <span aria-hidden className="ui-datepanel-range-body">
        {side('start', start)}
        <span className={`ui-datepanel-range-mid${days == null && start && end ? ' is-error' : ''}`}>
          <span className="ui-datepanel-range-days">
            {days != null ? `${days} 天` : start && end ? '順序顛倒' : ''}
          </span>
          <span className="ui-datepanel-range-arrow">→</span>
        </span>
        {side('end', end)}
      </span>
    </div>
  );
}

/** 解析預覽：「→ 2026/12/02（週三）· 明天」或「看不懂這個日期」 */
function PreviewLine({ text, today }: { text: string | null | undefined; today: string }) {
  if (text == null || !text.trim()) return null;
  const v = parseDateText(text, today);
  return (
    <div className={`ui-datepanel-preview${v ? '' : ' is-error'}`} aria-live="polite">
      {v
        ? `按 Enter 套用：${formatLongDate(v)} · ${relativeLabel(v, today)}`
        : '看不懂這個日期，可輸入 12/5、明天、下週五、+3'}
    </div>
  );
}

export function DatePanel({
  value,
  onCommit,
  today = todayString(),
  min,
  max,
  rangeStart,
  rangeEnd,
  inputLabel,
  draft: externalDraft,
  clearable = true,
  focusCalendar,
  footer,
  rangePart,
  quick,
  rangePicks,
  onRangeCommit,
}: DatePanelProps) {
  const [candidate, setCandidate] = useState<string | null>(null);
  const [text, setText] = useState(value);
  const [edited, setEdited] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const hintId = useId();

  useEffect(() => {
    if (inputLabel && !focusCalendar) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [inputLabel, focusCalendar]);

  const draft = inputLabel ? (edited ? text : null) : externalDraft;
  const parsed = draft != null && draft.trim() ? parseDateText(draft, today) : null;
  const showRange = rangePart != null || !!rangeStart || !!rangeEnd;
  const rv = rangeView(rangePart, rangeStart, rangeEnd, candidate ?? (parsed || null));

  const onInputKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const v = parseDateText(text, today);
      if (v != null) onCommit(v);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      wrapRef.current?.querySelector<HTMLElement>('.ui-cal-day[tabindex="0"]')?.focus();
    }
  };

  return (
    <div ref={wrapRef} className="ui-datepanel">
      {inputLabel && (
        <input
          ref={inputRef}
          className="ui-input ui-input--sm"
          aria-label={inputLabel}
          aria-describedby={hintId}
          placeholder="YYYY-MM-DD、12/5、明天、+3"
          value={text}
          autoComplete="off"
          onChange={(e) => {
            const t = e.target.value;
            setText(t);
            setEdited(true);
            if (isCompleteDateText(t)) {
              const v = parseDateText(t, today);
              if (v) onCommit(v);
            }
          }}
          onKeyDown={onInputKey}
        />
      )}
      {inputLabel && (
        <span id={hintId} className="sr-only">
          可輸入日期或「明天」「下週五」「+3」，按 Enter 套用；按向下鍵進入月曆
        </span>
      )}
      <PreviewLine text={draft} today={today} />
      {showRange && <RangeSummary start={rv.start} end={rv.end} part={rangePart} preview={rv.preview} />}
      <div className="ui-datepanel-quick" role="group" aria-label="快捷日期">
        {(quick ?? quickPicks(today)).map((q) => (
          <button
            key={q.label}
            type="button"
            className="ui-datepanel-chip"
            title={formatLongDate(q.value)}
            disabled={!inBounds(q.value, min, max)}
            aria-pressed={q.value === value}
            onClick={() => onCommit(q.value)}
          >
            {q.label}
            <span className="ui-datepanel-chip-sub">
              {`${Number(q.value.slice(5, 7))}/${Number(q.value.slice(8))} ${weekdayLabel(q.value)}`}
            </span>
          </button>
        ))}
      </div>
      {rangePicks && onRangeCommit && (
        <div className="ui-datepanel-ranges" role="group" aria-label="快捷區間">
          {rangePicks.map((r) => (
            <button
              key={r.label}
              type="button"
              className="ui-datepanel-pill"
              title={rangeSummaryText(r.start, r.end)}
              aria-pressed={r.start === rangeStart && r.end === rangeEnd}
              onClick={() => onRangeCommit(r.start, r.end)}
            >
              {r.label}
            </button>
          ))}
        </div>
      )}
      <Calendar
        value={value}
        today={today}
        min={min}
        max={max}
        rangeStart={rangeStart}
        rangeEnd={rangeEnd}
        rangePart={rangePart}
        onPick={onCommit}
        focusOnMount={focusCalendar}
        preview={parsed || undefined}
        onCandidateChange={setCandidate}
      />
      {(clearable || footer) && (
        <div className="ui-datepanel-foot">
          {footer}
          {clearable && (
            <button
              type="button"
              className="ui-datepanel-clear"
              disabled={!value}
              onClick={() => onCommit('')}
            >
              清除日期
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── DateInput ─────────────────────────────────

export type DateInputProps = Bounds & {
  value: string;
  onChange: (v: string) => void;
  id?: string;
  name?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  invalid?: boolean;
  disabled?: boolean;
  /** 允許清除（預設 true）；false 時清空文字會回復原值 */
  clearable?: boolean;
  size?: 'sm' | 'md';
  placeholder?: string;
  today?: string;
  className?: string;
  /** 面板的快捷選項（預設：今天 / 明天 / 下週一 / 一週後） */
  quick?: QuickPick[];
  /** 一次設定兩端的快捷區間；選取時呼叫 onRangeChange（由呼叫端同時更新開始與結束） */
  rangePicks?: RangePick[];
  onRangeChange?: (start: string, end: string) => void;
  'data-autofocus'?: boolean;
  'data-testid'?: string;
};

const POP_W = 300;

/**
 * 表單日期輸入：可直接打字（2026-12-05、12/5、明天、下週五、+3），旁邊顯示星期；
 * 點輸入框或月曆鈕、或按 ↓ 開啟選擇面板。面板以 popover（top layer）呈現，不會被抽屜、表格、對話框裁切。
 */
export const DateInput = forwardRef<HTMLInputElement, DateInputProps>(function DateInput(
  {
    value,
    onChange,
    id,
    name,
    'aria-label': ariaLabel,
    'aria-describedby': describedBy,
    invalid,
    disabled,
    clearable = true,
    size = 'md',
    placeholder = 'YYYY-MM-DD',
    today: todayProp,
    min,
    max,
    rangeStart,
    rangeEnd,
    rangePart,
    quick,
    rangePicks,
    onRangeChange,
    className = '',
    'data-autofocus': dataAutofocus,
    'data-testid': testId,
  },
  ref,
) {
  const today = todayProp ?? todayString();
  const [draft, setDraft] = useState<string | null>(null);
  const [open, setOpen] = useState<false | 'pointer' | 'keyboard'>(false);
  const [bad, setBad] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const popId = useId();
  useImperativeHandle(ref, () => inputRef.current!, []);

  const text = draft ?? value;
  const shown = draft == null ? value : parseDateText(draft, today) || '';

  const commit = useCallback(
    (v: string) => {
      setDraft(null);
      setBad(false);
      if (v === '' && !clearable) return;
      if (v !== value) onChange(v);
    },
    [clearable, onChange, value],
  );

  /** 失焦 / Enter：解析草稿；看不懂就回復原值 */
  const settle = (keepOnError: boolean) => {
    if (draft == null) return true;
    const v = parseDateText(draft, today);
    if (v == null) {
      if (keepOnError) {
        setBad(true);
        return false;
      }
      setDraft(null);
      setBad(false);
      return true;
    }
    commit(v);
    return true;
  };

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) inputRef.current?.focus();
  };

  // 定位：固定在輸入框下方，空間不足翻到上方；左右夾在視窗內
  useLayoutEffect(() => {
    const pop = popRef.current;
    const wrap = wrapRef.current;
    if (!open || !pop || !wrap) return;
    try {
      if (!pop.matches(':popover-open')) pop.showPopover?.();
    } catch {
      /* 不支援 popover 的環境（jsdom）以一般 fixed 元素呈現 */
    }
    const place = () => {
      const r = wrap.getBoundingClientRect();
      const h = pop.offsetHeight;
      const w = Math.min(POP_W, window.innerWidth - 16);
      let left = r.left;
      if (left + w > window.innerWidth - 8) left = Math.max(8, window.innerWidth - 8 - w);
      let top = r.bottom + 4;
      if (top + h > window.innerHeight - 8 && r.top - 4 - h > 8) top = r.top - 4 - h;
      else if (top + h > window.innerHeight - 8) top = window.innerHeight - 8 - h;
      pop.style.left = `${left}px`;
      pop.style.top = `${Math.max(8, top)}px`;
      pop.style.width = `${w}px`;
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter') {
      if (draft != null) {
        e.preventDefault();
        e.stopPropagation();
        if (settle(true)) setOpen(false);
      } else if (open) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen('keyboard');
      if (open) popRef.current?.querySelector<HTMLElement>('.ui-cal-day[tabindex="0"]')?.focus();
    } else if (e.key === 'Escape') {
      if (open || draft != null) {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        setDraft(null);
        setBad(false);
      }
    }
  };

  const weekday = shown ? weekdayLabel(shown) : '';

  return (
    <span
      ref={wrapRef}
      className={`ui-input-wrap ui-date ${className}`}
      data-testid={testId}
      onBlur={(e) => {
        if (wrapRef.current?.contains(e.relatedTarget as Node)) return;
        settle(false);
        setOpen(false);
      }}
      onKeyDown={(e) => {
        // 面板內（月曆、快捷鈕）按 Esc：關閉面板並把焦點還給輸入框，不往外關掉對話框
        if (e.key === 'Escape' && open && e.target !== inputRef.current) {
          e.preventDefault();
          e.stopPropagation();
          close(true);
        }
      }}
    >
      <input
        ref={inputRef}
        id={id}
        name={name}
        type="text"
        inputMode="text"
        autoComplete="off"
        className={`ui-input${size === 'sm' ? ' ui-input--sm' : ''} ui-input--has-end ui-date-input`}
        aria-label={ariaLabel}
        aria-describedby={describedBy}
        aria-invalid={invalid || bad || undefined}
        aria-haspopup="dialog"
        aria-expanded={!!open}
        aria-controls={open ? popId : undefined}
        placeholder={placeholder}
        disabled={disabled}
        value={text}
        data-autofocus={dataAutofocus || undefined}
        onChange={(e) => {
          const t = e.target.value;
          setBad(false);
          if (isCompleteDateText(t)) {
            const v = parseDateText(t, today);
            if (v) {
              commit(v);
              return;
            }
          }
          if (t === '' && clearable) {
            commit('');
            return;
          }
          setDraft(t);
        }}
        onClick={() => !disabled && setOpen((o) => o || 'pointer')}
        onKeyDown={onKeyDown}
      />
      <span className="ui-input-end ui-date-end">
        {weekday && (
          <span className="ui-date-weekday" aria-hidden>
            {weekday.slice(1)}
          </span>
        )}
        <button
          type="button"
          className="ui-date-btn"
          aria-label="開啟日曆"
          aria-expanded={!!open}
          tabIndex={-1}
          disabled={disabled}
          onClick={() => (open ? close(true) : setOpen('keyboard'))}
        >
          <Icon name="calendar" />
        </button>
      </span>
      {open && (
        <div
          ref={popRef}
          id={popId}
          popover="manual"
          role="dialog"
          aria-label="選擇日期"
          className="ui-date-pop"
        >
          <DatePanel
            value={value}
            draft={draft}
            today={today}
            min={min}
            max={max}
            rangeStart={rangeStart}
            rangeEnd={rangeEnd}
            rangePart={rangePart}
            quick={quick}
            rangePicks={rangePicks}
            onRangeCommit={
              onRangeChange &&
              ((a, b) => {
                setDraft(null);
                setBad(false);
                onRangeChange(a, b);
                close(true);
              })
            }
            clearable={clearable}
            focusCalendar={open === 'keyboard'}
            onCommit={(v) => {
              commit(v);
              close(true);
            }}
          />
        </div>
      )}
    </span>
  );
});
