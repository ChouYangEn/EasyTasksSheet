import { useMemo, type ReactNode } from 'react';
import { hasActiveFilters } from '../../lib/filters.ts';
import { useProjects, useStatuses, useTasks } from '../../lib/hooks.ts';
import { useTaskFilters } from '../../lib/useTaskFilters.ts';
import { NoFilterResults } from '../../shell/FilterBar.tsx';
import { ErrorState, Icon } from '../../ui/index.ts';
import { ViewTabsActions } from '../../shell/ViewTabs.tsx';
import { AddTaskButton } from '../tasks/NoTasksYet.tsx';
import { DependencyMarksToggle } from '../delay-link/DependencyBadge.tsx';
import { KanbanBoard } from './KanbanBoard.tsx';
import { KanbanSkeleton } from './KanbanColumn.tsx';
import { visibleStatuses } from './kanbanModel.ts';
import './kanban.css';

/** Kanban 檢視（/tasks/kanban）：欄 = 狀態，拖曳改狀態 / 順序（docs/design/task-kanban.md） */
export function KanbanPage() {
  const { filters, clearFilters } = useTaskFilters();
  const tasksQ = useTasks(filters);
  const statusesQ = useStatuses();
  const projectsQ = useProjects();

  const statuses = useMemo(() => visibleStatuses(statusesQ.data ?? [], filters), [statusesQ.data, filters]);

  let body: ReactNode;
  if ((tasksQ.isError && !tasksQ.data) || (statusesQ.isError && !statusesQ.data)) {
    body = (
      <ErrorState
        error={tasksQ.error ?? statusesQ.error}
        onRetry={() => {
          void tasksQ.refetch();
          void statusesQ.refetch();
        }}
      />
    );
  } else if (!tasksQ.data || !statusesQ.data) {
    body = <KanbanSkeleton />;
  } else if (hasActiveFilters(filters) && tasksQ.data.length === 0) {
    body = <NoFilterResults />;
  } else {
    body = (
      <>
        {tasksQ.data.length === 0 && <KanbanEmptyHint />}
        <KanbanBoard
          tasks={tasksQ.data}
          statuses={statuses}
          filters={filters}
          projects={projectsQ.data ?? []}
          onClearFilters={clearFilters}
        />
      </>
    );
  }

  return (
    <section className="kanban" aria-label="任務看板">
      <ViewTabsActions>
        <DependencyMarksToggle />
      </ViewTabsActions>
      {body}
    </section>
  );
}

/** 一張卡片都還沒有時，看板上方的一行說明（欄位照常顯示，各欄底下也能直接新增） */
function KanbanEmptyHint() {
  return (
    <div className="kanban-empty-hint" data-testid="no-tasks-yet">
      <Icon name="kanban" size={16} />
      <span className="kanban-empty-hint-text">
        <strong>還沒有任務</strong>
        <span>新增後會依狀態排進下面各欄。</span>
      </span>
      <AddTaskButton size="sm" />
    </div>
  );
}
