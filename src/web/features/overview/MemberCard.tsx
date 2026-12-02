import { useState } from 'react';
import { Link } from 'react-router';
import type {
  ActivityResponse,
  MemberActivityWeek,
  MemberSummary,
  OverviewResponse,
  StatusTotal,
} from '../../../shared/overview.ts';
import type { StatusCategory } from '../../../shared/projects.ts';
import { statusStyle, statusTone } from '../../lib/colors.ts';
import { openTask } from '../../lib/openTask.ts';
import { dueAttrs } from '../../lib/dates.ts';
import { Avatar, Badge, Button, Tooltip, UpdatedAt } from '../../ui/index.ts';
import { formatHours, shortDate } from './useOverview.ts';
import { MemberWeeks } from './WeeksActivity.tsx';

const DOING_LIMIT = 3;
const CATEGORY_LABEL: Record<StatusCategory, string> = { todo: '待辦', doing: '進行中', done: '完成' };

function listUrl(params: { assignee?: string; status?: number[] }) {
  const sp = new URLSearchParams();
  if (params.assignee) sp.set('assignee', params.assignee);
  if (params.status?.length) sp.set('status', params.status.join(','));
  const s = sp.toString();
  return `/tasks/list${s ? `?${s}` : ''}`;
}

function RemainingHours({ hours, unestimated }: { hours: number; unestimated: number }) {
  const text = <span className="ov-card-hours">未完成預估 {formatHours(hours)}</span>;
  return unestimated > 0 ? (
    <Tooltip content={`${unestimated} 筆未填預估工時`}>
      <span tabIndex={0}>{text}</span>
    </Tooltip>
  ) : (
    text
  );
}

/**
 * 成員卡片（docs/design/gantt-overview.md §B3；狀態標示依 docs/design/ui-b-p5.md §3）：
 * 沒有進行中任務的成員用中性色「可以接新任務」，加入未滿 7 天的用「剛加入」，都不用警示色。
 */
export function MemberCard({
  member,
  statuses,
  today,
  activity,
  newcomer = false,
}: {
  member: MemberSummary;
  statuses: StatusTotal[];
  today: string;
  /** 加入未滿 7 天且沒有進行中任務：標「剛加入」，不標「可以接新任務」 */
  newcomer?: boolean;
  /** 近三週（§B5）；尚未載入或失敗時不顯示 */
  activity?: { weeks: MemberActivityWeek[]; meta: ActivityResponse['weeks']; max: number };
}) {
  const [expanded, setExpanded] = useState(false);
  const { user, doing, counts, overdue, idle } = member;
  const statusById = new Map(statuses.map((s) => [s.statusId, s]));
  const idsOf = (cat: StatusCategory) => statuses.filter((s) => s.category === cat).map((s) => s.statusId);
  const shown = expanded ? doing : doing.slice(0, DOING_LIMIT);
  const rest = doing.length - shown.length;
  const stateLabel = !idle ? null : newcomer ? '剛加入' : '可以接新任務';

  return (
    <article
      className="ov-card"
      aria-label={`${user.displayName}${stateLabel ? `（${stateLabel}）` : ''}`}
      data-testid={`member-card-${user.id}`}
      data-state={!idle ? 'busy' : newcomer ? 'new' : 'available'}
    >
      <header className="ov-card-head">
        <Avatar user={user} size="md" tooltip={false} />
        <Link className="ov-card-name" to={listUrl({ assignee: String(user.id) })}>
          {user.displayName}
        </Link>
        {stateLabel ? (
          <Badge tone="neutral">{stateLabel}</Badge>
        ) : overdue > 0 ? (
          <Badge tone="danger">逾期 {overdue}</Badge>
        ) : null}
      </header>

      {idle ? (
        <p className="ov-card-empty">沒有進行中的任務</p>
      ) : (
        <ul className="ov-card-doing">
          {shown.map((t) => {
            const s = statusById.get(t.statusId);
            const tone = s ? statusTone(s) : 'doing';
            return (
              <li key={t.id} className="ov-doing-row">
                <span className="ui-dot ui-dot--md ov-doing-dot" style={statusStyle(tone)} />
                <button
                  type="button"
                  className="ov-doing-title"
                  onClick={() => openTask(t.id)}
                  title={t.title}
                >
                  {t.title}
                </button>
                {t.dueDate && <DoingDue date={t.dueDate} today={today} />}
                <UpdatedAt at={t.updatedAt} by={t.updatedBy} />
              </li>
            );
          })}
          {rest > 0 && (
            <li>
              <Button variant="ghost" size="sm" onClick={() => setExpanded(true)}>
                + 另外 {rest} 筆
              </Button>
            </li>
          )}
        </ul>
      )}

      <p className="ov-card-counts">
        {(['todo', 'doing', 'done'] as const).map((cat, i) => (
          <span key={cat}>
            {i > 0 && <span className="ov-sep"> · </span>}
            <Link to={listUrl({ assignee: String(user.id), status: idsOf(cat) })}>
              {CATEGORY_LABEL[cat]} <strong>{counts[cat]}</strong>
            </Link>
          </span>
        ))}
      </p>

      {activity && (
        <MemberWeeks
          name={user.displayName}
          weeks={activity.weeks}
          meta={activity.meta}
          max={activity.max}
          statuses={statuses}
        />
      )}

      <footer className="ov-card-foot">
        <RemainingHours hours={member.remainingHours} unestimated={member.unestimatedCount} />
        {member.lastUpdatedAt != null && <UpdatedAt at={member.lastUpdatedAt} prefix="最近更新" />}
      </footer>
    </article>
  );
}

/** 未指派卡（虛線邊、固定排最後） */
export function UnassignedCard({ data }: { data: OverviewResponse['unassigned'] }) {
  return (
    <article className="ov-card ov-card--unassigned" aria-label="未指派" data-testid="member-card-unassigned">
      <header className="ov-card-head">
        <Avatar user={null} size="md" tooltip={false} />
        <span className="ov-card-name">未指派</span>
      </header>
      <p className="ov-card-empty">{data.openCount} 筆未完成任務尚未指派</p>
      <footer className="ov-card-foot">
        <RemainingHours hours={data.remainingHours} unestimated={data.unestimatedCount} />
        <Link to="/tasks/list?assignee=none" className="ov-link">
          前往指派 →
        </Link>
      </footer>
    </article>
  );
}

/** 進行中任務的到期日：逾期 / 今天到期以共用語意上色（docs/design/date-picker.md） */
function DoingDue({ date, today }: { date: string; today: string }) {
  const { note, ...due } = dueAttrs(date, false, today);
  return (
    <span {...due} className={`ov-doing-due ui-due${due['data-due'] === 'overdue' ? ' is-overdue' : ''}`}>
      {shortDate(date)}
      {note && <span className="sr-only">，{note}</span>}
    </span>
  );
}
