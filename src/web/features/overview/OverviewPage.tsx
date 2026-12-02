import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { OverviewResponse } from '../../../shared/overview.ts';
import { statusStyle, statusTone } from '../../lib/colors.ts';
import { todayString } from '../../lib/format.ts';
import { useStatusesById, useTasks } from '../../lib/hooks.ts';
import { EmptyState, ErrorState, Skeleton } from '../../ui/index.ts';
import { Gantt } from '../gantt/Gantt.tsx';
import { isScheduled } from '../gantt/timeline.ts';
import { EngIssuesSection } from './EngIssues.tsx';
import { MemberCard, UnassignedCard } from './MemberCard.tsx';
import { teamMax } from './activity.ts';
import { groupMembers, NEW_MEMBER_DAYS, type MemberGroups } from './memberGroups.ts';
import { formatWeekRange, useOverview, useOverviewActivity } from './useOverview.ts';
import { TeamWeeks } from './WeeksActivity.tsx';
import { NoTasksYet } from '../tasks/NoTasksYet.tsx';
import './overview.css';

const AVAILABLE_SECTION_ID = 'overview-available';

type Member = OverviewResponse['members'][number];

/**
 * 總覽（團隊近況的第一個頁籤，/team）：統計列、成員卡片、工程問題、精簡甘特圖。
 * 成員卡片依序是「進行中」→「可以接新任務」→「剛加入」（docs/design/ui-b-p5.md §3）。
 */
export function OverviewPage() {
  const overview = useOverview();

  return (
    <div className="ov-page">
      {overview.isPending ? (
        <OverviewSkeleton />
      ) : overview.isError && !overview.data ? (
        <ErrorState error={overview.error} onRetry={() => overview.refetch()} />
      ) : (
        <OverviewBody data={overview.data!} now={overview.dataUpdatedAt} />
      )}
      <EngIssuesSection />
      <CompactGantt members={overview.data?.members} />
    </div>
  );
}

function OverviewBody({ data, now }: { data: OverviewResponse; now: number }) {
  const { totals, members, unassigned, today } = data;
  // now = 這份資料抓回來的時刻：用來判斷「加入未滿 7 天」
  const groups = groupMembers(members, now);
  const { busy, available, newcomers } = groups;
  const totalTasks = totals.byStatus.reduce((n, s) => n + s.count, 0);
  const activity = useOverviewActivity().data;
  const activityMax = teamMax(activity);
  const activityOf = (userId: number) => {
    const weeks = activity?.members.find((m) => m.userId === userId)?.weeks;
    return activity && weeks ? { weeks, meta: activity.weeks, max: activityMax } : undefined;
  };

  const card = (m: Member, newcomer = false) => (
    <MemberCard
      key={m.user.id}
      member={m}
      statuses={totals.byStatus}
      today={today}
      activity={activityOf(m.user.id)}
      newcomer={newcomer}
    />
  );

  return (
    <>
      <StatsRow data={data} groups={groups} canJump={totalTasks > 0} />
      {activity && <TeamWeeks data={activity} />}
      {totalTasks === 0 ? (
        <NoTasksYet description="新增任務並指派給成員後，這裡會顯示每個人手上的工作。" />
      ) : members.length === 0 ? (
        <>
          <EmptyState title="還沒有列入統計的成員" description="可在成員管理開啟「列入總覽統計」" />
          {unassigned.openCount > 0 && (
            <div className="ov-grid">
              <UnassignedCard data={unassigned} />
            </div>
          )}
        </>
      ) : (
        <>
          {(busy.length > 0 || unassigned.openCount > 0) && (
            <section className="ov-section" aria-labelledby="ov-busy-title">
              <h2 className="ov-section-title" id="ov-busy-title">
                進行中<span className="ov-section-count">（{busy.length}）</span>
              </h2>
              <div className="ov-grid">
                {busy.map((m) => card(m))}
                {unassigned.openCount > 0 && <UnassignedCard data={unassigned} />}
              </div>
            </section>
          )}
          {available.length > 0 && (
            <section
              className="ov-section"
              id={AVAILABLE_SECTION_ID}
              aria-labelledby="ov-available-title"
              tabIndex={-1}
            >
              <h2 className="ov-section-title" id="ov-available-title">
                可以接新任務<span className="ov-section-count">（{available.length}）</span>
              </h2>
              <div className="ov-grid">{available.map((m) => card(m))}</div>
            </section>
          )}
          {newcomers.length > 0 && (
            <section className="ov-section" aria-labelledby="ov-new-title">
              <h2 className="ov-section-title" id="ov-new-title">
                剛加入<span className="ov-section-count">（{newcomers.length}）</span>
              </h2>
              <p className="ov-section-note">
                加入未滿 {NEW_MEMBER_DAYS} 天，先熟悉環境，不列在「可以接新任務」。
              </p>
              <div className="ov-grid">{newcomers.map((m) => card(m, true))}</div>
            </section>
          )}
        </>
      )}
    </>
  );
}

function StatsRow({
  data,
  groups,
  canJump,
}: {
  data: OverviewResponse;
  groups: MemberGroups<Member>;
  /** 下方有成員卡片區可以捲過去（全站還沒有任務時沒有） */
  canJump: boolean;
}) {
  const { totals, weekRange } = data;
  const total = totals.byStatus.reduce((n, s) => n + s.count, 0);
  const availableCount = groups.available.length;
  const availableBody = (
    <>
      <span className="ov-stat-label">可以接新任務</span>
      <span className="ov-stat-value">{availableCount} 人</span>
      <span className="ov-stat-hint">共 {totals.activeMembers} 位成員</span>
    </>
  );

  return (
    <div className="ov-stats">
      <div className="ov-stat" data-testid="stat-overdue">
        <span className="ov-stat-label">逾期</span>
        <span className={`ov-stat-value${totals.overdue > 0 ? ' is-danger' : ''}`}>{totals.overdue} 筆</span>
        <Link to="/tasks/list?focus=overdue" className="ov-stat-hint ov-link">
          查看 →
        </Link>
      </div>
      <div className="ov-stat" data-testid="stat-done-week">
        <span className="ov-stat-label">本週完成</span>
        <span className="ov-stat-value">{totals.doneThisWeek} 筆</span>
        <span className="ov-stat-hint">{formatWeekRange(weekRange)}</span>
      </div>
      {/* 中性色、排在逾期與本週完成之後；有人可以接才能點（捲到下方那一區） */}
      {availableCount > 0 && canJump ? (
        <button
          type="button"
          className="ov-stat ov-stat--button"
          data-testid="stat-available"
          onClick={() => {
            const el = document.getElementById(AVAILABLE_SECTION_ID);
            el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            el?.focus({ preventScroll: true });
          }}
        >
          {availableBody}
        </button>
      ) : (
        <div className="ov-stat" data-testid="stat-available">
          {availableBody}
        </div>
      )}
      <div className="ov-stat ov-stat--wide" data-testid="stat-status">
        <span className="ov-stat-label">狀態分佈</span>
        <div
          className="ov-dist"
          role="img"
          aria-label={totals.byStatus.map((s) => `${s.name} ${s.count}`).join('、')}
        >
          {total === 0 ? (
            <span className="ov-dist-empty" />
          ) : (
            totals.byStatus
              .filter((s) => s.count > 0)
              .map((s) => (
                <span
                  key={s.statusId}
                  className="ov-dist-seg"
                  style={{ flexGrow: s.count, ...statusStyle(statusTone(s)) }}
                />
              ))
          )}
        </div>
        <div className="ov-legend">
          {totals.byStatus.map((s) => (
            <Link key={s.statusId} to={`/tasks/list?status=${s.statusId}`} className="ov-legend-item">
              <span className="ui-dot ui-dot--md ov-doing-dot" style={statusStyle(statusTone(s))} />
              {s.name} <strong>{s.count}</strong>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 精簡版甘特圖：負責人分組、週刻度、唯讀，只顯示未完成且已排程的任務 */
function CompactGantt({ members }: { members: OverviewResponse['members'] | undefined }) {
  const tasks = useTasks();
  const statusesById = useStatusesById();
  const [today] = useState(() => todayString());
  const open = useMemo(
    () =>
      (tasks.data ?? []).filter((t) => isScheduled(t) && statusesById.get(t.statusId)?.category !== 'done'),
    [tasks.data, statusesById],
  );
  const order = useMemo(
    () => (members ?? []).map((m) => ({ id: m.user.id, displayName: m.user.displayName })),
    [members],
  );

  return (
    <section className="ov-section" aria-labelledby="ov-gantt-title">
      <div className="ov-section-head">
        <h2 className="ov-section-title" id="ov-gantt-title">
          甘特圖進度
        </h2>
        <Link to="/tasks/gantt?group=assignee" className="ov-link">
          開啟完整甘特圖 →
        </Link>
      </div>
      {tasks.isPending || !members ? (
        <div className="ov-gantt-skeleton">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} height={14} width={`${40 + ((i * 23) % 50)}%`} />
          ))}
        </div>
      ) : tasks.isError && !tasks.data ? (
        <ErrorState error={tasks.error} onRetry={() => tasks.refetch()} />
      ) : (
        <Gantt
          compact
          tasks={open}
          groupBy="assignee"
          scale="week"
          today={today}
          members={order}
          ariaLabel="甘特圖進度（精簡）"
        />
      )}
    </section>
  );
}

function OverviewSkeleton() {
  return (
    <>
      <div className="ov-stats" aria-busy="true" aria-label="載入中">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`ov-stat${i === 3 ? ' ov-stat--wide' : ''}`}>
            <Skeleton width={64} />
            <Skeleton width={48} height={24} />
            <Skeleton width={80} />
          </div>
        ))}
      </div>
      <div className="ov-grid">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="ov-card">
            <Skeleton width="50%" height={16} />
            <Skeleton width="90%" />
            <Skeleton width="70%" />
            <Skeleton width="60%" />
          </div>
        ))}
      </div>
    </>
  );
}
