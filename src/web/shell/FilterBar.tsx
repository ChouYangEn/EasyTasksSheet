import { useEffect, useId, useMemo, useState } from 'react';
import { ColorDot } from '../ui/Badge.tsx';
import {
  hasActiveFilters,
  TASK_FOCUS,
  TASK_FOCUS_LABELS,
  type AssigneeFilter,
  type TaskFocus,
} from '../lib/filters.ts';
import { openAdminDialog } from '../features/tasks/adminUi.ts';
import { useProjects, useStatuses, useTasks, useUsers } from '../lib/hooks.ts';
import { useCan } from '../lib/permissions.ts';
import { statusStyle, statusTone } from '../lib/colors.ts';
import { FILTER_SEARCH_ATTR } from '../lib/shortcuts.ts';
import { useIsMobile } from '../lib/storage.ts';
import { useTaskFilters } from '../lib/useTaskFilters.ts';
import {
  Avatar,
  Button,
  EmptyState,
  Icon,
  Input,
  MultiSelect,
  Select,
  Skeleton,
  type SelectOption,
} from '../ui/index.ts';

const SEARCH_DEBOUNCE_MS = 300;

/** 「只看」選項（不限 + 六個條件；docs/design/admin-oversight.md §4.3） */
const FOCUS_OPTIONS: SelectOption<TaskFocus | 'all'>[] = [
  { value: 'all', label: '不限' },
  ...TASK_FOCUS.map((f) => ({ value: f, label: TASK_FOCUS_LABELS[f] })),
];

/** 篩選後無結果時各檢視顯示的空狀態（含「清除篩選」） */
export function NoFilterResults() {
  const { clearFilters } = useTaskFilters();
  return (
    <EmptyState
      icon="search"
      title="沒有符合條件的任務"
      action={
        <Button variant="secondary" onClick={clearFilters}>
          清除篩選
        </Button>
      }
    />
  );
}

/**
 * 任務篩選列：搜尋（debounce 300ms，replace 寫入 URL）+ 專案 / 負責人 / 狀態多選 + 清除篩選 + 結果數。
 * 狀態完全由 URL 驅動（useTaskFilters）。結果數與各檢視共用同一個 useTasks 查詢。
 *
 * 手機（< 768px，docs/design/ui-b-p4.md §6）：這一列黏在頂部，四個下拉全部攤開會佔掉三分之一個螢幕，
 * 所以只留搜尋框與一顆「篩選」；點了才展開專案 / 負責人 / 狀態 / 只看。已經套用條件時預設展開，
 * 收起來時按鈕上寫著套用了幾項，不會忘記自己篩過。
 */
export function FilterBar() {
  const { filters, setFilters, clearFilters } = useTaskFilters();
  const tasks = useTasks(filters);
  const projects = useProjects();
  const users = useUsers();
  const statuses = useStatuses();
  const canCreateProject = useCan('projects.create');
  const canManageProjects = useCan('projects.manage');
  const [showArchived, setShowArchived] = useState(false);
  const mobile = useIsMobile();
  const controlsId = useId();
  /** 搜尋以外套用了幾項條件（專案 / 負責人 / 狀態 / 只看） */
  const applied =
    Number(filters.project.length > 0) +
    Number(filters.assignee.length > 0) +
    Number(filters.status.length > 0) +
    Number(!!filters.focus);
  const [expanded, setExpanded] = useState(applied > 0);
  const showControls = !mobile || expanded;

  const [q, setQ] = useState(filters.q);
  const [urlQ, setUrlQ] = useState(filters.q);
  // URL 由外部改變（上一頁、清除篩選）時同步輸入框
  if (filters.q !== urlQ) {
    setUrlQ(filters.q);
    if (filters.q !== q.trim()) setQ(filters.q);
  }
  useEffect(() => {
    if (q.trim() === filters.q) return;
    const t = window.setTimeout(() => setFilters({ q }, { replace: true }), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [q, filters.q, setFilters]);

  const projectOptions = useMemo<SelectOption<number>[]>(
    () =>
      (projects.data ?? [])
        .filter((p) => showArchived || !p.isArchived || filters.project.includes(p.id))
        .map((p) => ({
          value: p.id,
          label: p.isArchived ? `${p.name}（已封存）` : p.name,
          leading: <ColorDot color={p.color} size="md" />,
        })),
    [projects.data, filters.project, showArchived],
  );
  const assigneeOptions = useMemo<SelectOption<AssigneeFilter>[]>(
    () => [
      { value: 'none', label: '未指派', leading: <Avatar user={null} size="xs" tooltip={false} /> },
      ...(users.data ?? [])
        .filter((u) => u.isActive || filters.assignee.includes(u.id))
        .map((u) => ({
          value: u.id,
          label: u.displayName,
          leading: <Avatar user={u} size="xs" tooltip={false} />,
        })),
    ],
    [users.data, filters.assignee],
  );
  const statusOptions = useMemo<SelectOption<number>[]>(
    () =>
      (statuses.data ?? []).map((s) => ({
        value: s.id,
        label: s.name,
        leading: (
          <span
            className="ui-dot ui-dot--md"
            style={{ color: 'var(--status-dot)', ...statusStyle(statusTone(s)) }}
          />
        ),
      })),
    [statuses.data],
  );

  const hasArchived = (projects.data ?? []).some((p) => p.isArchived);
  const onlyDefaultProject = !!projects.data && projects.data.filter((p) => !p.isArchived).length <= 1;
  const active = hasActiveFilters(filters);
  return (
    <div
      className="filter-bar"
      role="search"
      aria-label="篩選任務"
      data-collapsed={(mobile && !expanded) || undefined}
    >
      <Input
        wrapperClassName="filter-search"
        icon="search"
        placeholder="搜尋任務…"
        aria-label="搜尋任務"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (q) setQ('');
            else e.currentTarget.blur();
          }
        }}
        end={
          q ? (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              icon="x"
              aria-label="清除搜尋"
              onClick={() => setQ('')}
            />
          ) : null
        }
        {...{ [FILTER_SEARCH_ATTR]: '' }}
      />
      {mobile && (
        <Button
          variant="secondary"
          className="filter-toggle"
          aria-expanded={expanded}
          aria-controls={expanded ? controlsId : undefined}
          aria-label={applied > 0 ? `篩選（已套用 ${applied} 項）` : '篩選'}
          data-active={applied > 0 || undefined}
          data-testid="filter-toggle"
          onClick={() => setExpanded((v) => !v)}
        >
          篩選{applied > 0 ? ` ${applied}` : ''}
          <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={14} />
        </Button>
      )}
      {/* 桌面版這一層不參與版面（display: contents）；手機收起時整組不顯示 */}
      <div className="filter-controls" id={controlsId} hidden={!showControls}>
        <MultiSelect
          label="專案"
          options={projectOptions}
          value={filters.project}
          onChange={(project) => setFilters({ project })}
          footer={
            canCreateProject || canManageProjects || hasArchived
              ? (close) => (
                  <>
                    {canCreateProject && (
                      <button
                        type="button"
                        className="ui-option"
                        onClick={() => {
                          close();
                          // 建立後自動套用成為目前的專案篩選
                          openAdminDialog({
                            kind: 'add-project',
                            onCreated: (p) => {
                              setShowArchived(false);
                              setFilters({ project: [p.id] });
                            },
                          });
                        }}
                      >
                        <Icon name="plus" />
                        <span className="ui-option-label">新增專案</span>
                      </button>
                    )}
                    {canManageProjects && (
                      <button
                        type="button"
                        className="ui-option"
                        onClick={() => {
                          close();
                          openAdminDialog({ kind: 'manage-projects' });
                        }}
                      >
                        <Icon name="pencil" />
                        <span className="ui-option-label">管理專案…</span>
                      </button>
                    )}
                    {hasArchived && (
                      <button type="button" className="ui-option" onClick={() => setShowArchived((v) => !v)}>
                        <Icon name={showArchived ? 'eyeOff' : 'eye'} />
                        <span className="ui-option-label">{showArchived ? '隱藏已封存' : '顯示已封存'}</span>
                      </button>
                    )}
                  </>
                )
              : undefined
          }
        />
        {canCreateProject && onlyDefaultProject && (
          <span className="adm-faint" data-testid="project-hint">
            可以新增自己的專案
          </span>
        )}
        <MultiSelect
          label="負責人"
          options={assigneeOptions}
          value={filters.assignee}
          onChange={(assignee) => setFilters({ assignee })}
        />
        <MultiSelect
          label="狀態"
          options={statusOptions}
          value={filters.status}
          onChange={(status) => setFilters({ status })}
        />
        <Select<TaskFocus | 'all'>
          aria-label="只看"
          className="filter-focus"
          active={!!filters.focus}
          options={FOCUS_OPTIONS}
          value={filters.focus ?? 'all'}
          onChange={(v) => setFilters({ focus: v === 'all' ? null : v })}
          renderValue={(o) => (
            <span className="ui-select-label" data-testid="filter-focus-value">
              {filters.focus ? `只看：${o?.label ?? ''}` : '只看'}
            </span>
          )}
        />
        {active && (
          <Button
            variant="ghost"
            onClick={() => {
              setQ('');
              clearFilters();
            }}
          >
            清除篩選
          </Button>
        )}
      </div>
      <span className="filter-count" aria-live="polite">
        {tasks.isPending ? <Skeleton width={48} height={12} /> : `共 ${tasks.data?.length ?? 0} 筆`}
      </span>
    </div>
  );
}
