import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Task } from '../../../shared/tasks.ts';
import { statusStyle, statusTone } from '../../lib/colors.ts';
import { emptyFilters } from '../../lib/filters.ts';
import { useStatusesById, useTasks } from '../../lib/hooks.ts';
import { Button, Input } from '../../ui/index.ts';

const MAX_OPTIONS = 8;

/**
 * 搜尋並選一個任務（標題關鍵字、鍵盤上下 + Enter）。已選時顯示標題與「更換」。
 * 自動化規則的「監看哪個任務」「套用到哪個任務」與任務詳情的快速規則共用。
 */
export function TaskPicker({
  value,
  valueTitle,
  onChange,
  exclude = [],
  label,
  autoFocus = false,
}: {
  value: number | null | undefined;
  /** 已選任務的顯示文字（未給時從任務清單找） */
  valueTitle?: string;
  onChange: (task: Pick<Task, 'id' | 'title'>) => void;
  exclude?: number[];
  label: string;
  autoFocus?: boolean;
}) {
  const [editing, setEditing] = useState(value == null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const all = useTasks(emptyFilters());
  const statuses = useStatusesById();

  useEffect(() => {
    if (editing && (autoFocus || value != null)) inputRef.current?.focus();
    // 只在切換到編輯模式時聚焦
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  const options = useMemo(() => {
    const skip = new Set(exclude);
    const kw = query.trim().toLowerCase();
    return (all.data ?? [])
      .filter((t) => t.id > 0 && !skip.has(t.id) && (!kw || t.title.toLowerCase().includes(kw)))
      .slice(0, MAX_OPTIONS);
  }, [all.data, exclude, query]);
  const activeIndex = Math.min(active, Math.max(0, options.length - 1));

  if (!editing && value != null) {
    const title = valueTitle ?? all.data?.find((t) => t.id === value)?.title ?? `任務 #${value}`;
    return (
      <div className="auto-picked">
        <span className="auto-picked-title" title={title}>
          {title}
        </span>
        <Button variant="ghost" size="sm" aria-label={`更換${label}`} onClick={() => setEditing(true)}>
          更換
        </Button>
      </div>
    );
  }

  const pick = (t: Task) => {
    onChange({ id: t.id, title: t.title });
    setQuery('');
    setEditing(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(options.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const t = options[activeIndex];
      if (t) pick(t);
    } else if (e.key === 'Escape' && value != null) {
      e.preventDefault();
      e.stopPropagation();
      setEditing(false);
    }
  };

  return (
    <div className="auto-picker">
      <Input
        ref={inputRef}
        size="sm"
        icon="search"
        placeholder="搜尋任務標題…"
        aria-label={label}
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={options[activeIndex] ? `${listId}-${options[activeIndex].id}` : undefined}
        aria-autocomplete="list"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul className="auto-options" role="listbox" id={listId} aria-label={`${label}：符合的任務`}>
        {options.length === 0 && (
          <li className="auto-muted auto-option-empty" role="presentation">
            {all.isPending ? '載入中…' : '沒有符合的任務'}
          </li>
        )}
        {options.map((t, i) => {
          const s = statuses.get(t.statusId);
          return (
            <li
              key={t.id}
              id={`${listId}-${t.id}`}
              role="option"
              aria-selected={i === activeIndex}
              className="auto-option"
              onMouseEnter={() => setActive(i)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(t)}
            >
              <span
                className="auto-status-dot"
                style={statusStyle(s ? statusTone(s) : 'todo')}
                aria-hidden="true"
              />
              <span className="auto-option-title">{t.title}</span>
              {s && <span className="auto-option-hint">{s.name}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
