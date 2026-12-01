import { useState, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import type { AttentionGroup, InsightsResponse, InsightsTask } from '../../../shared/insights.ts';
import { TASK_FOCUS_LABELS, type TaskFocus } from '../../../shared/tasks.ts';
import { statusStyle, statusTone } from '../../lib/colors.ts';
import { useStatusesById } from '../../lib/hooks.ts';
import { openTask } from '../../lib/openTask.ts';
import { Alert, Avatar, DueDate, UpdatedAt } from '../../ui/index.ts';
import { defaultAttentionKey, focusLink, reasonText, taskRangeText } from './model.ts';

/** 需要留意（C 部分）：左側六類（垂直分段選單）、右側該類任務清單 */
export function AttentionPanel({
  data,
  tasksById,
}: {
  data: InsightsResponse;
  tasksById: Map<number, InsightsTask>;
}) {
  const [picked, setPicked] = useState<TaskFocus | null>(null);
  const groups = data.attention;
  const selected = picked ?? defaultAttentionKey(groups);
  const allZero = groups.every((g) => g.count === 0);

  if (allZero)
    return (
      <section className="ins-card" aria-labelledby="ins-attention-title">
        <h2 className="ins-title" id="ins-attention-title">
          需要留意
        </h2>
        <Alert tone="success" role="status">
          目前沒有需要留意的項目
        </Alert>
      </section>
    );

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const i = groups.findIndex((g) => g.key === selected);
    const next = groups[(i + (e.key === 'ArrowDown' ? 1 : -1) + groups.length) % groups.length]!;
    setPicked(next.key);
    document.getElementById(`ins-tab-${next.key}`)?.focus();
  };

  const group = groups.find((g) => g.key === selected) ?? groups[0]!;
  return (
    <section className="ins-card" aria-labelledby="ins-attention-title">
      <h2 className="ins-title" id="ins-attention-title">
        需要留意
      </h2>
      <div className="ins-attention">
        <div
          className="ins-tabs"
          role="tablist"
          aria-orientation="vertical"
          aria-label="需要留意的類別"
          onKeyDown={onKeyDown}
        >
          {groups.map((g) => (
            <button
              key={g.key}
              id={`ins-tab-${g.key}`}
              type="button"
              role="tab"
              aria-selected={g.key === group.key}
              aria-controls="ins-attention-list"
              tabIndex={g.key === group.key ? 0 : -1}
              className={`ins-tab${g.count === 0 ? ' is-zero' : ''}`}
              data-testid={`ins-tab-${g.key}`}
              onClick={() => setPicked(g.key)}
            >
              <span className="ins-tab-label">{TASK_FOCUS_LABELS[g.key]}</span>
              <span className="ins-tab-count" data-testid={`ins-count-${g.key}`}>
                {g.count}
              </span>
            </button>
          ))}
        </div>
        <AttentionList group={group} tasksById={tasksById} today={data.today} />
      </div>
    </section>
  );
}

function AttentionList({
  group,
  tasksById,
  today,
}: {
  group: AttentionGroup;
  tasksById: Map<number, InsightsTask>;
  today: string;
}) {
  const statusesById = useStatusesById();
  const titleOf = (id: number) => tasksById.get(id)?.title;
  const rest = group.count - group.items.length;
  return (
    <div
      className="ins-list"
      id="ins-attention-list"
      role="tabpanel"
      aria-labelledby={`ins-tab-${group.key}`}
      data-testid="ins-attention-list"
    >
      <div className="ins-list-head">
        <h3 className="ins-list-title">
          {TASK_FOCUS_LABELS[group.key]}（{group.count}）
        </h3>
        <Link to={focusLink(group.key)} className="ins-link" data-testid="ins-open-list">
          在清單開啟 →
        </Link>
      </div>
      {group.items.length === 0 ? (
        <p className="ins-none">目前沒有符合的任務</p>
      ) : (
        <ul className="ins-items">
          {group.items.map((item) => {
            const t = tasksById.get(item.taskId);
            if (!t) return null;
            const status = statusesById.get(t.statusId);
            const reason = reasonText(group.key, item, { titleOf, today });
            return (
              <li key={item.taskId} className="ins-item" data-testid={`ins-item-${t.id}`}>
                <span
                  className="ui-dot ui-dot--md ins-item-dot"
                  style={{ color: 'var(--status-dot)', ...statusStyle(status ? statusTone(status) : 'todo') }}
                  title={status?.name}
                  aria-hidden="true"
                />
                <div className="ins-item-main">
                  <button type="button" className="ins-item-title" onClick={() => openTask(t.id)}>
                    {t.title}
                  </button>
                  {reason.detail && <span className="ins-item-detail">{reason.detail}</span>}
                </div>
                <Avatar userId={t.assigneeId} size="sm" />
                <span className="ins-item-date">
                  {t.dueDate ? (
                    <>
                      {t.startDate &&
                        t.startDate !== t.dueDate &&
                        `${taskRangeText(t.startDate, null, today)}–`}
                      <DueDate date={t.dueDate} today={today} />
                    </>
                  ) : (
                    taskRangeText(t.startDate, null, today) || '—'
                  )}
                </span>
                <span
                  // 逾期沿用全站到期日語意（ui/date.css 的 .ui-due[data-due]），不另訂顏色
                  className={`ins-reason ins-reason--${reason.tone}${reason.tone === 'overdue' ? ' ui-due' : ''}`}
                  data-due={reason.tone === 'overdue' ? 'overdue' : undefined}
                  data-testid="ins-reason"
                >
                  {reason.text}
                  {group.key === 'stale' && item.lastActivityAt != null && (
                    <>
                      {' · '}
                      <UpdatedAt at={item.lastActivityAt} prefix="最後活動" focusable={false} />
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {rest > 0 && (
        <p className="ins-more">
          另有 {rest} 筆，
          <Link to={focusLink(group.key)} className="ins-link">
            在清單開啟查看
          </Link>
        </p>
      )}
    </div>
  );
}
