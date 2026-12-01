import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { InsightsResponse, InsightsTask, WorkloadCell, WorkloadRow } from '../../../shared/insights.ts';
import { statusStyle, statusTone } from '../../lib/colors.ts';
import { useStatusesById } from '../../lib/hooks.ts';
import { openTask } from '../../lib/openTask.ts';
import { Avatar, Tooltip } from '../../ui/index.ts';
import { DependencyBadges } from '../delay-link/DependencyBadge.tsx';
import {
  hoursText,
  loadLevel,
  memberGanttLink,
  memberListLink,
  memberUnscheduledLink,
  remainingHours,
  sortWorkloadMembers,
  taskRangeText,
  weekCaption,
  weekLabel,
  type MemberRef,
} from './model.ts';

type Line = { ref: MemberRef; name: string; row: WorkloadRow };
/** 展開的格：成員 + 週索引（'unscheduled' = 未排程欄） */
type Open = { ref: MemberRef; col: number | 'unscheduled' };

/**
 * 每週負載（D 部分）：每人 × 每週的件數與剩餘工時；點一格在表格下方列出那些任務。
 * 只用中性 / accent 深淺，不用紅橘琥珀；成員依姓名排序、不依負載（docs/product-principles.md）。
 */
export function WorkloadTable({
  data,
  tasksById,
}: {
  data: InsightsResponse;
  tasksById: Map<number, InsightsTask>;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const lines = useMemo<Line[]>(
    () => [
      ...sortWorkloadMembers(data.workload.members).map((m) => ({
        ref: m.user.id as MemberRef,
        name: m.user.displayName,
        row: m as WorkloadRow,
      })),
      { ref: 'none' as const, name: '未指派', row: data.workload.unassigned },
    ],
    [data.workload],
  );
  const toggle = (next: Open) =>
    setOpen((cur) => (cur && cur.ref === next.ref && cur.col === next.col ? null : next));
  const isOpen = (ref: MemberRef, col: Open['col']) => open?.ref === ref && open.col === col;
  const openLine = open ? lines.find((l) => l.ref === open.ref) : undefined;

  return (
    <section className="ins-card" aria-labelledby="ins-workload-title">
      <div className="ins-card-head">
        <h2 className="ins-title" id="ins-workload-title">
          每週負載
        </h2>
        <span className="ins-hint">大約的數字，方便安排；有填預估工時才顯示小時</span>
      </div>
      {data.workload.members.length === 0 && (
        <p className="ins-none">還沒有列入統計的成員，可在成員管理開啟『列入總覽統計』</p>
      )}
      <div className="ins-table-wrap">
        <table className="ins-table" data-testid="ins-workload">
          <thead>
            <tr>
              <th scope="col" className="ins-th-member">
                成員
              </th>
              {data.weeks.map((w) => (
                <th key={w.start} scope="col" title={`${w.start} 至 ${w.end}`}>
                  {weekLabel(w)}
                </th>
              ))}
              <th scope="col" title="沒有開始日與到期日的未完成任務">
                未排程
              </th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={String(l.ref)} data-testid={`ins-row-${l.ref}`}>
                <th scope="row" className="ins-th-member">
                  <Link to={memberListLink(l.ref)} className="ins-member">
                    {l.ref === 'none' ? (
                      <Avatar user={null} size="sm" tooltip={false} />
                    ) : (
                      <Avatar user={{ id: l.ref, displayName: l.name }} size="sm" tooltip={false} />
                    )}
                    <span className="ins-member-name">{l.name}</span>
                  </Link>
                </th>
                {l.row.weeks.map((c, i) => (
                  <td key={i}>
                    <LoadCell
                      cell={c}
                      label={`${l.name} · ${weekCaption(data.weeks[i]!)}`}
                      pressed={isOpen(l.ref, i)}
                      testId={`ins-cell-${l.ref}-${i}`}
                      onClick={() => toggle({ ref: l.ref, col: i })}
                    />
                  </td>
                ))}
                <td>
                  {l.row.unscheduled.count === 0 ? (
                    <span className="ins-cell-empty">0</span>
                  ) : (
                    <button
                      type="button"
                      className="ins-cell ins-cell--plain"
                      aria-pressed={isOpen(l.ref, 'unscheduled')}
                      aria-label={`${l.name} · 未排程 ${l.row.unscheduled.count} 件`}
                      data-testid={`ins-cell-${l.ref}-unscheduled`}
                      onClick={() => toggle({ ref: l.ref, col: 'unscheduled' })}
                    >
                      {l.row.unscheduled.count}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && openLine && (
        <Detail
          line={openLine}
          col={open.col}
          data={data}
          tasksById={tasksById}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

function LoadCell({
  cell,
  label,
  pressed,
  testId,
  onClick,
}: {
  cell: WorkloadCell;
  label: string;
  pressed: boolean;
  testId: string;
  onClick: () => void;
}) {
  if (cell.count === 0)
    return (
      <span className="ins-cell-empty" aria-label={`${label}：沒有任務`}>
        —
      </span>
    );
  const hours = cell.hoursKnown > 0 ? hoursText(cell.hours) : null;
  return (
    <button
      type="button"
      className={`ins-cell ins-load-${loadLevel(cell.count)}`}
      aria-pressed={pressed}
      aria-label={`${label}：${cell.count} 件${hours ? `，${hours}` : ''}${cell.busy ? '，偏滿' : ''}`}
      data-testid={testId}
      onClick={onClick}
    >
      <span className="ins-cell-main">
        {cell.count} 件
        {cell.busy && (
          <Tooltip content={`這週同時有 ${cell.count} 件任務，可以看看是否需要調整`}>
            <span className="ins-busy">偏滿</span>
          </Tooltip>
        )}
      </span>
      {hours && (
        <Tooltip content={`${cell.count} 件中有 ${cell.hoursKnown} 件填了預估工時`}>
          <span className="ins-cell-hours">{hours}</span>
        </Tooltip>
      )}
    </button>
  );
}

function Detail({
  line,
  col,
  data,
  tasksById,
  onClose,
}: {
  line: Line;
  col: number | 'unscheduled';
  data: InsightsResponse;
  tasksById: Map<number, InsightsTask>;
  onClose: () => void;
}) {
  const statusesById = useStatusesById();
  const cell = col === 'unscheduled' ? null : line.row.weeks[col]!;
  const ids = cell ? cell.taskIds : line.row.unscheduled.taskIds;
  const tasks = ids.map((id) => tasksById.get(id)).filter((t): t is InsightsTask => !!t);
  const caption =
    col === 'unscheduled'
      ? `${line.name} · 未排程 · ${tasks.length} 件`
      : `${line.name} · ${weekCaption(data.weeks[col]!)} · ${cell!.count} 件` +
        (cell!.hoursKnown > 0
          ? ` · 約 ${Math.round(cell!.hours)} 小時（${cell!.hoursKnown} 件有填估時）`
          : '');
  return (
    <div className="ins-detail" data-testid="ins-detail" role="region" aria-label={caption}>
      <div className="ins-detail-head">
        <span className="ins-detail-title">{caption}</span>
        <button type="button" className="ins-link ins-detail-close" onClick={onClose}>
          收合
        </button>
      </div>
      <ul className="ins-detail-list">
        {tasks.map((t) => {
          const status = statusesById.get(t.statusId);
          const r = remainingHours(t);
          return (
            <li key={t.id} className="ins-detail-item" data-testid={`ins-detail-${t.id}`}>
              <span
                className="ui-dot ui-dot--md"
                style={{ color: 'var(--status-dot)', ...statusStyle(status ? statusTone(status) : 'todo') }}
                title={status?.name}
                aria-hidden="true"
              />
              <button type="button" className="ins-item-title" onClick={() => openTask(t.id)}>
                {t.title}
              </button>
              <span className="ins-detail-date">{taskRangeText(t.startDate, t.dueDate, data.today)}</span>
              {r != null && <span className="ins-detail-hours">剩{hoursText(r)}</span>}
              {t.isBlocked && <DependencyBadges task={t} />}
            </li>
          );
        })}
      </ul>
      <div className="ins-detail-links">
        {col === 'unscheduled' ? (
          <Link to={memberUnscheduledLink(line.ref)} className="ins-link" data-testid="ins-gantt-link">
            在甘特圖查看 →
          </Link>
        ) : (
          <Link to={memberGanttLink(line.ref)} className="ins-link" data-testid="ins-gantt-link">
            在甘特圖查看 →
          </Link>
        )}
        <Link to={memberListLink(line.ref)} className="ins-link">
          在清單查看 →
        </Link>
      </div>
    </div>
  );
}
